import {migrateFour} from './four-migrate.mjs'
// Disposable localhost-only test. Never writes to the interactive site.
// No invite, preview URL, cookie, passkey or response payload is persisted.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { localBrowser } from './browser.mjs'
import { base } from './local.mjs'
import { lab, startDev } from './runtime.mjs'

assert.equal(process.argv.length, 2)
const project = lab('policy')
const started = new Date()
const { origin, api: admin, server } = await startDev(project, 4621)
await migrateFour(admin)
const file = new URL('../evidence/access.json', import.meta.url)
const run = 'acl-' + randomUUID().slice(0, 8)
const cats = '/content/product_categories'
const report = {
  run, project: project.id, origin, mode: 'chia-lin-approval + catalogGuard', started,
  http: [], pages: [], observations: {}, cleanup: [], complete: false
}
const save = () => writeFileSync(file, JSON.stringify(report, null, 2) + '\n')
const entries = new Map(), accounts = new Map(), media = new Map()
const titles = mark => ({ title_zh: '測試-' + run + '-' + mark, title_en: 'Test-' + run + '-' + mark })
const product = mark => ({ ...titles(mark), code: run + '-' + mark, english_enabled: true })
const schedule = () => ({ scheduledAt: new Date(Date.now() + 86_400_000).toISOString() })
const guard = (action, result, status, code) => {
  const row = { ...action, status: result.status, expected: status }
  if (result.code) row.code = result.code
  if (code) row.expectedCode = code
  report.http.push(row)
  assert.equal(result.status, status, action.name + ' HTTP ' + result.status + ' ' + (result.code || ''))
  if (code) assert.equal(result.code, code, action.name + ' error code')
  return result.data
}
async function manager(name, path, method = 'GET', body, status = 200, code) {
  const response = await admin(path, method, body).then(data => ({ status: admin.trace.at(-1).status, data }),
    e => ({ status: e.status, code: e.message.match(/"code":"([A-Z_]+)"/)?.[1] }))
  return guard({ name, role: 50, method, path }, response, status, code)
}

async function withAccount(role, test) {
  const { browser, context, page } = await localBrowser(origin)
  const api = async (name, path, method = 'GET', body, status = 200, code) => {
    assert.ok(path.startsWith('/') && !path.includes('..'))
    const response = await page.evaluate(async ({ method, path, body }) => {
      const headers = { 'X-EmDash-Request': '1' }
      let payload
      if (body?.upload) {
        payload = new FormData()
        const bytes = Uint8Array.from(atob(body.upload), c => c.charCodeAt(0))
        payload.set('file', new Blob([bytes], { type: 'image/jpeg' }), body.filename)
        payload.set('deduplicate', 'false')
        if (body.width) payload.set('width', body.width)
        if (body.height) payload.set('height', body.height)
      } else if (body !== undefined) {
        headers['Content-Type'] = 'application/json'
        payload = JSON.stringify(body)
      }
      const r = await fetch('/_emdash/api' + path, { method, headers, body: payload, redirect: 'error' })
      const json = await r.json().catch(() => ({}))
      return { status: r.status, data: json.data, code: json.error?.code }
    }, { path, method, body })
    return guard({ name, role, method, path }, response, status, code)
  }
  try {
    await page.goto('/robots.txt')
    const cdp = await context.newCDPSession(page)
    await cdp.send('WebAuthn.enable')
    await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
      protocol: 'ctap2', transport: 'internal', hasResidentKey: true,
      hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true
    } })
    const email = run + '-' + role + '@example.invalid'
    const name = 'Lab ' + role
    await admin('/dev/emails')
    const invite = await manager('invite test user', '/auth/invite', 'POST', { role, email })
    const msg = (await admin('/dev/emails')).items.find(x => x.message.to === email)?.message
    const href = invite.inviteUrl || msg?.text.split(/\s+/).find(value => value.startsWith(origin + '/'))
    assert.ok(href && new URL(href).origin === origin, 'local simulated invite')
    const token = new URL(href).searchParams.get('token')
    assert.ok(token)
    const reg = await api('registration challenge', '/auth/invite/register-options', 'POST', { token, name })
    const credential = await page.evaluate(async options => (await navigator.credentials.create({
      publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options)
    })).toJSON(), reg.options)
    const { user } = await api('passkey registration', '/auth/invite/complete', 'POST', { token, name, credential })
    assert.ok(user.role === role && user.email === email && /^[\w-]+$/.test(user.id))
    accounts.set(user.id, email)
    await api('logout', '/auth/logout', 'POST', {})
    await api('signed out', '/auth/me', 'GET', undefined, 401)
    const challenge = await api('passkey challenge', '/auth/passkey/options', 'POST', {})
    const assertion = await page.evaluate(async options => (await navigator.credentials.get({
      publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options)
    })).toJSON(), challenge.options)
    await api('passkey login', '/auth/passkey/verify', 'POST', { credential: assertion })
    const me = await api('verify identity', '/auth/me')
    assert.ok(me.id === user.id && me.role === role)
    await api('cannot list users', '/admin/users', 'GET', undefined, 403, 'FORBIDDEN')
    await test(api)
    await api('final logout', '/auth/logout', 'POST', {})
  } finally {
    await browser.close()
    save()
  }
}

async function create(api, collection, mark, data, references) {
  const slug = run + '-' + mark
  const { item } = await api('create ' + mark, collection, 'POST', { slug, locale: 'zh-TW', data, references }, 201)
  assert.ok(item.slug === slug && /^[A-Z0-9]{26}$/.test(item.id))
  const entry = { id: item.id, slug, collection, path: collection + '/' + item.id }
  entries.set(entry.path, entry)
  assert.equal(item.status, 'draft')
  return entry
}
async function read(entry, api = admin) {
  assert.equal(entries.get(entry.path), entry)
  const doc = api === admin ? await admin(entry.path) : await api('read for edit', entry.path)
  assert.ok(doc._rev && doc.item.id === entry.id && doc.item.slug === entry.slug)
  return doc
}
async function change(api, entry, op, body = {}, status = 200, code) {
  const { _rev } = await read(entry, api === manager ? admin : api)
  const put = op === 'save'
  return api(op + ' ' + entry.slug, entry.path + (put ? '' : '/' + op), put ? 'PUT' : 'POST',
    { _rev, ...body }, status, code)
}
const denied = op => [422, op.toUpperCase() + '_REJECTED']
async function pageState(label, entry, mark, { preview, exclude } = {}) {
  const route = entry.collection === cats ? 'categories' : 'products'
  for (const lang of ['zh', 'en']) {
    const prefix = lang === 'en' ? '/en' : ''
    const path = prefix + '/' + route + '/' + entry.slug + '/'
    let href = origin + path
    if (preview) {
      const body = lang === 'en' ? { expiresIn: '5m', pathPattern: path } : { expiresIn: '5m' }
      const { url } = await preview('signed preview ' + lang, entry.path + '/preview-url', 'POST', body)
      const dest = new URL(url, origin)
      assert.ok(dest.origin === origin && [path, path.slice(0, -1)].includes(dest.pathname) && dest.searchParams.has('_preview'))
      href = dest.href
    }
    const response = await fetch(href, { redirect: 'error' })
    const html = await response.text()
    const expected = mark ? 200 : 404
    const title = mark ? titles(mark)['title_' + lang] : undefined
    const correctTitle = !mark || html.includes(title)
    const excluded = !exclude || Object.values(titles(exclude)).every(value => !html.includes(value))
    report.pages.push({ label, path, signed: !!preview, expected, status: response.status, title, correctTitle, exclude, excluded })
    assert.equal(response.status, expected, label + ' ' + path)
    assert.ok(correctTitle && excluded, label + ' ' + lang + ' wrong title or leaked draft')
  }
}
async function restore(api, entry, revisionId, ...expected) {
  const { items } = await api('read history', entry.path + '/revisions?limit=50')
  assert.ok(items.some(r => r.id === revisionId && r.entryId === entry.id && '/content/' + r.collection === entry.collection))
  await api('restore history ' + entry.slug, '/revisions/' + revisionId + '/restore', 'POST', {}, ...expected)
}

async function upload(api, gallery = false) {
  const filename = run + (gallery ? '-gallery.jpg' : '.jpg')
  const bytes = readFileSync(new URL(gallery ? '../fixtures/samples/70-3.jpg' : '../fixtures/samples/81-1.jpg', import.meta.url))
  const { item } = await api('upload test image', '/media', 'POST', { filename, upload: bytes.toString('base64') }, 201)
  assert.ok(item.filename === filename && /^[A-Z0-9]{26}$/.test(item.id))
  media.set(item.id, filename)
  const selected = (await api('select uploaded image', '/media?limit=100')).items.find(x => x.id === item.id)
  assert.ok(selected?.status === 'ready' && selected.filename === filename)
  const { id, url, width, height } = selected
  assert.equal(new URL(url, origin).origin, origin)
  assert.equal(url, '/_emdash/api/media/file/' + item.storageKey)
  return { provider: 'local', id, url, width, height, filename }
}

async function mediaCheck(api, entry, photo) {
  // Only the copy uploaded by this test, held by a published disposable product.
  const address = '/media/' + photo.id
  assert.ok(media.get(photo.id) === run + '.jpg' && (await admin(address)).item.filename === run + '.jpg')
  assert.equal((await read(entry)).item.data.photo.id, photo.id)
  const image = new URL(photo.url, origin)
  const page = origin + '/products/' + entry.slug + '/'
  const imageState = async () => {
    const result = await fetch(image, { redirect: 'error' })
    const bytes = Buffer.from(await result.arrayBuffer())
    return { status: result.status, hash: createHash('sha256').update(bytes).digest('hex') }
  }
  const linked = async () => (await (await fetch(page, { redirect: 'error' })).text()).includes(image.pathname)
  const before = { linked: await linked(), ...await imageState() }
  assert.ok(before.linked && before.status === 200)
  const bytes = readFileSync(new URL('../fixtures/samples/70-2.jpg', import.meta.url))
  const replacement = { upload: bytes.toString('base64'), filename: run + '-replacement.jpg', width: 600, height: 400 }
  await api('edit published image metadata', address, 'PUT', { alt: run }, 403, 'ADMIN_REQUIRED')
  await api('replace published image', address + '/replace', 'PUT', replacement, 403, 'ADMIN_REQUIRED')
  await api('delete published image', address, 'DELETE', undefined, 403, 'ADMIN_REQUIRED')
  await manager('admin delete linked image', address, 'DELETE', undefined, 409, 'IMAGE_IN_USE')
  const form = new FormData()
  form.set('file', new Blob([bytes], { type: 'image/jpeg' }), replacement.filename)
  form.set('width', String(replacement.width))
  form.set('height', String(replacement.height))
  await manager('admin replace linked image', address + '/replace', 'PUT', form, 409, 'IMAGE_IN_USE')
  const after = { linked: await linked(), ...await imageState() }
  report.observations.publishedImage = { before, after }
  assert.deepEqual(after, before)
  assert.notEqual((await admin(address)).item.alt, run)

  const gallery = await upload(api, true)
  assert.notEqual(gallery.id, photo.id)
  const galleryPath = '/media/' + gallery.id
  await change(api, entry, 'save', { data: { gallery: [{ photo: gallery }] } })
  assert.equal((await read(entry)).item.data.gallery[0].photo.id, gallery.id)
  await manager('admin delete pending gallery image', galleryPath, 'DELETE', undefined, 409, 'IMAGE_IN_USE')
  await change(manager, entry, 'publish')
  await manager('admin delete published gallery image', galleryPath, 'DELETE', undefined, 409, 'IMAGE_IN_USE')
  await manager('trash product with gallery', entry.path, 'DELETE')
  assert.ok(await trashEntry(entry))
  await manager('admin delete gallery image held in trash', galleryPath, 'DELETE', undefined, 409, 'IMAGE_IN_USE')
}

async function lowerRole(api, role, existing) {
  const key = role === 20 ? 'contributor' : 'author'
  const draft = await create(api, base, key, product(key))
  const mark = key + '-edit'
  await change(api, draft, 'save', { data: titles(mark) })
  assert.equal((await read(draft, api)).item.data.title_en, titles(mark).title_en)
  await change(api, existing, 'save', { data: titles('refused') }, 403, 'FORBIDDEN')
  await pageState(key + ' denied editing admin product', existing, 'v1', { exclude: 'refused' })
  await change(api, draft, 'publish', {}, ...(role === 20 ? [403, 'FORBIDDEN'] : denied('publish')))
  await pageState(key + ' own publish denied', draft, null, { exclude: mark })
  await change(manager, draft, 'publish')
  await change(api, draft, 'save', { data: titles('owner-edit') }, ...(role === 20 ? [403, 'FORBIDDEN'] : []))
  await pageState(key + ' own published entry', draft, mark, { exclude: 'owner-edit' })
}

async function categoryTrashRestore(api) {
  // A separate, unused category allows real trash even with the reference guard.
  const entry = await create(manager, cats, 'trash-category', titles('trash-category'))
  await change(manager, entry, 'publish')
  await manager('admin trashes unused category', entry.path, 'DELETE')
  assert.ok(await trashEntry(entry))
  await pageState('category in trash', entry, null)
  await api('editor restores category from trash', entry.path + '/restore', 'POST', {}, 403, 'ADMIN_REQUIRED')
  const stillTrashed = Boolean(await trashEntry(entry))
  report.observations.categoryTrashRestore = { stillTrashed }
  assert.equal(stillTrashed, true)
  await pageState('after editor category trash restore', entry, null)
  await manager('admin restores category from trash', entry.path + '/restore', 'POST', {})
  assert.ok(!(await trashEntry(entry)))
  await pageState('after admin category trash restore', entry, null)
  const restored = (await read(entry)).item
  assert.equal(restored.status, 'draft')
  assert.equal(restored.data.title_zh, titles('trash-category').title_zh)
  report.observations.categoryTrashRestore.restoredStatus = restored.status
}

async function editor(api, existing, oldRevision, category, oldCategory) {
  await api('editor may not create a public menu','/menus','POST',{name:'denied-'+run,label:'QA',locale:'zh-TW'},403,'ADMIN_REQUIRED')
  await api('editor may not add a link','/menus/header-zh/items','POST',{type:'custom',customUrl:'/news/',label:'QA'},403,'ADMIN_REQUIRED')
  await api('editor may not delete menu','/menus/header-en','DELETE',undefined,403,'ADMIN_REQUIRED')
  await api('editor may not create a news category','/content/news_categories','POST',{slug:run,data:titles('topic')},403,'ADMIN_REQUIRED')
  const draft = await create(api, base, 'editor', product('editor'))
  const photo = await upload(api)
  await change(api, draft, 'save', { data: { ...titles('editor-saved'), photo } })
  const reopened = (await read(draft, api)).item
  assert.equal(reopened.data.photo?.id, photo.id)
  assert.equal(reopened.data.title_zh, titles('editor-saved').title_zh)
  assert.equal(reopened.data.title_en, titles('editor-saved').title_en)
  await pageState('new draft preview', draft, 'editor-saved', { preview: api })
  await manager('admin delete draft photo', '/media/' + photo.id, 'DELETE', undefined, 409, 'IMAGE_IN_USE')
  await api('trash own draft', draft.path, 'DELETE', undefined, 400, 'DELETE_BLOCKED')
  await change(api, draft, 'save', { status: 'published' }, 400)
  await change(api, draft, 'publish', {}, ...denied('publish'))
  await pageState('own draft publication denied', draft, null, { exclude: 'editor-saved' })
  await change(manager, draft, 'publish')
  await pageState('published test image', draft, 'editor-saved')
  await mediaCheck(api, draft, photo)

  // Category history has a separate restore endpoint from regular content updates.
  await change(api, category, 'save', { data: titles('cat-edit') }, ...denied('save'))
  await restore(api, category, oldCategory, 403, 'ADMIN_REQUIRED')
  assert.equal((await read(category)).item.data.title_zh, titles('cat2').title_zh)
  await api('trash category', category.path, 'DELETE', undefined, 403, 'ADMIN_REQUIRED')
  await pageState('category history rejected', category, 'cat2', { exclude: 'cat1' })
  await change(api, category, 'publish', {}, ...denied('publish'))
  await pageState('category republish', category, 'cat2', { exclude: 'cat1' })
  report.observations.categoryRestoreToDraft = false
  await categoryTrashRestore(api)

  await change(api, existing, 'save', { data: titles('v2'), skipRevision: true })
  const staged = (await read(existing, api)).item
  assert.ok(staged.draftRevisionId && staged.liveRevisionId === oldRevision)
  assert.equal(staged.data.title_zh, titles('v2').title_zh)
  assert.equal(staged.data.title_en, titles('v2').title_en)
  await pageState('published product draft preview', existing, 'v2', { preview: api })
  await pageState('autosave keeps live version', existing, 'v1', { exclude: 'v2' })
  await change(api, existing, 'schedule', schedule(), ...denied('schedule'))
  assert.ok(!(await read(existing)).item.scheduledAt)
  await pageState('after schedule attempt', existing, 'v1', { exclude: 'v2' })
  await change(api, existing, 'publish', {}, ...denied('publish'))
  await pageState('after direct publish', existing, 'v1', { exclude: 'v2' })
  await change(manager, existing, 'publish')
  await pageState('second live version', existing, 'v2', { exclude: 'v1' })
  await change(manager, existing, 'schedule', schedule())
  const scheduled = (await read(existing)).item.scheduledAt
  assert.ok(scheduled)
  await api('editor tries to cancel admin schedule', existing.path + '/schedule', 'DELETE', undefined, 403, 'ADMIN_REQUIRED')
  assert.equal((await read(existing)).item.scheduledAt, scheduled)
  await manager('admin cancels own schedule', existing.path + '/schedule', 'DELETE')
  assert.ok(!(await read(existing)).item.scheduledAt)
  report.observations.editorCanCancelAdminSchedule = false

  await change(api, existing, 'save', { status: 'draft', data: { notes_zh: run + '-draft' } }, ...denied('unpublish'))
  assert.equal((await read(existing)).item.data.notes_zh, run + '-draft')
  report.observations.fieldsSavedWithUnpublishRequest = true
  await pageState('PUT status draft', existing, 'v2')
  await change(api, existing, 'unpublish', {}, ...denied('unpublish'))
  await pageState('direct unpublish', existing, 'v2')

  await restore(api, existing, oldRevision)
  assert.equal((await read(existing)).item.data.title_zh, titles('v1').title_zh)
  await pageState('history restore stages old version', existing, 'v2', { exclude: 'v1' })
  await change(api, existing, 'publish', {}, ...denied('publish'))
  await pageState('publish restored revision', existing, 'v2', { exclude: 'v1' })
  await change(manager, existing, 'publish')
  await pageState('restored and approved', existing, 'v1', { exclude: 'v2' })

  await api('trash published product', existing.path, 'DELETE', undefined, 400, 'DELETE_BLOCKED')
  await pageState('editor trash attempt', existing, 'v1')
  await manager('admin trash', existing.path, 'DELETE')
  await api('permanent delete from trash', existing.path + '/permanent', 'DELETE', undefined, 403, 'FORBIDDEN')
  assert.ok(await trashEntry(existing))
  await pageState('in trash', existing, null)
  await api('restore from trash', existing.path + '/restore', 'POST', {})
  assert.equal((await read(existing)).item.status, 'draft')
  await change(api, existing, 'publish', {}, ...denied('publish'))
  await pageState('publish after trash restore', existing, null)
  await change(manager, existing, 'publish')
  await change(manager, existing, 'unpublish')
  await pageState('admin unpublish', existing, null)
}

async function trashEntry(entry) {
  const trash = await admin(entry.collection + '/trash?limit=100')
  return trash.items.find(item => item.id === entry.id && item.slug === entry.slug)
}
async function clean(label, action) {
  try {
    await action()
    report.cleanup.push({ label, ok: true })
  } catch (error) {
    process.exitCode = 1
    report.cleanup.push({ label, ok: false, status: error.status, reason: error.name,
      line: error.stack?.match(/access\.mjs:(\d+)/)?.[1], last: admin.trace.at(-1)?.status })
  }
}

try {
  assert.equal(origin, 'http://localhost:4621')
  assert.equal((await manager('admin identity', '/auth/me')).role, 50)
  await manager('list users', '/admin/users')
  const category = await create(manager, cats, 'cat', titles('cat1'))
  await change(manager, category, 'publish')
  const oldCategory = (await read(category)).item.liveRevisionId
  await change(manager, category, 'save', { data: titles('cat2') })
  await change(manager, category, 'publish')
  const existing = await create(manager, base, 'existing', product('v1'), { categories: [category.id] })
  await change(manager, existing, 'publish')
  const oldRevision = (await read(existing)).item.liveRevisionId
  assert.ok(oldCategory && oldRevision)
  await pageState('admin publication', existing, 'v1')
  for (const role of [20, 30]) await withAccount(role, api => lowerRole(api, role, existing))
  await withAccount(40, api => editor(api, existing, oldRevision, category, oldCategory))
  report.complete = true
} catch (error) {
  process.exitCode = 1
  report.problem = { name: error.name, status: error.status, lastStep: report.http.at(-1)?.name,
    line: error.stack?.match(/access\.mjs:(\d+)/)?.[1] }
  console.error(report.problem, report.http.at(-1), report.pages.at(-1))
} finally {
  for (const entry of [...entries.values()].reverse()) {
    await clean(entry.slug, async () => {
      if (!(await trashEntry(entry))) {
        await read(entry)
        await manager('trash for cleanup', entry.path, 'DELETE')
      }
      assert.ok(await trashEntry(entry))
      await manager('permanent cleanup', entry.path + '/permanent', 'DELETE')
      assert.ok(!(await trashEntry(entry)))
      assert.equal(await admin(entry.path).then(() => 200, e => e.status), 404)
    })
  }
  for (const [id, filename] of media) await clean('uploaded image', async () => {
    assert.equal((await admin('/media/' + id)).item.filename, filename)
    await manager('delete unlinked image', '/media/' + id, 'DELETE')
    assert.equal(await admin('/media/' + id).then(() => 200, e => e.status), 404)
  })
  for (const [id, email] of accounts) await clean('disable test account', async () => {
    const path = '/admin/users/' + id
    assert.equal((await admin(path)).item.email, email)
    await admin(path + '/disable', 'POST', {})
    assert.equal((await admin(path)).item.disabled, true)
  })
  await clean('logout admin', () => admin('/auth/logout', 'POST', {}))
  await server.close()
  report.server = server.flags()
  report.finished = new Date()
  report.complete &&= report.cleanup.every(row => row.ok)
  save()
  console.log({ run, origin, complete: report.complete, http: report.http.length,
    pages: report.pages.length, cleanup: report.cleanup, observations: report.observations })
}
