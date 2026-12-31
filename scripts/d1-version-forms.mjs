// Verify that the optional translation UI can be absent on all seven forms.
// CDP uses a local virtual authenticator and the dev mail sink only.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFileSync, readFileSync } from 'node:fs'
import { startFour } from './four-lab.mjs'
import { localBrowser } from './browser.mjs'
import { seedMenus } from './nav4b-seed.mjs'
const port = 4676
const report = { start: new Date(), port, cases: [], locks: {}, translationPanel: false, complete: false }
const save = () => writeFileSync('evidence/4d/security-version-forms-'+project.id+'.json', JSON.stringify(report, null, 2) + '\n')
const { server, project, api, origin } = await startFour('forms', port, { version: 'backup-4b/interactive', before: ({ dir }) => {
  const file = dir + '/src/admin2a/editor.mjs'
  const prev = readFileSync(file, 'utf8')
  const next = prev.replace('= mountTranslations(form,collection)', '= undefined')
  assert.notEqual(prev, next)
  writeFileSync(file, next)
} })
assert.equal(origin, 'http://localhost:' + port)
report.copy = project.id
const { browser, page: admin } = await localBrowser(origin)
const other = await localBrowser(origin)
const editor = other.page
for (const page of [admin, editor]) page.setDefaultTimeout(28000)

async function editorLogin({ page, context }) {
  await page.goto('/robots.txt')
  assert.equal(new URL(page.url()).origin, origin)
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport: 'internal', hasResidentKey: true,
    hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true
  } })
  const editorApi = async (path, body) => {
    assert.equal(new URL(page.url()).origin, origin)
    return page.evaluate(async ({ path, body }) => {
      const r = await fetch('/_emdash/api' + path, {
        method: body ? 'POST' : 'GET', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-EmDash-Request': '1' },
        body: JSON.stringify(body)
      })
      const data = await r.json()
      if (!r.ok || !data.success) throw Error('Editor API HTTP ' + r.status)
      return data.data
    }, { path, body })
  }
  const email = 'test-' + randomUUID().slice(0, 8) + '@example.invalid'
  const name = '測試編輯者'
  await api('/dev/emails')
  const invite = await api('/auth/invite', 'POST', { role: 40, email })
  const message = (await api('/dev/emails')).items.find(x => x.message.to === email)?.message
  const url = invite.inviteUrl || message?.text.match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+\/[^\s<>"]*token=[a-zA-Z0-9._-]+/)[0]
  assert.ok(url && ['localhost','127.0.0.1'].includes(new URL(url).hostname))
  const token = new URL(url).searchParams.get('token')
  assert.ok(token)
  const registration = await editorApi('/auth/invite/register-options', { token, name })
  const credential = await page.evaluate(async options => (await navigator.credentials.create({
    publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options)
  })).toJSON(), registration.options)
  const { user } = await editorApi('/auth/invite/complete', { token, name, credential })
  const who = await editorApi('/auth/me')
  assert.ok(who.id === user.id && who.role === 40)
  await editorApi('/auth/me', { action: 'dismissWelcome' })
  return editorApi
}
const matches = (path, method) => r => r.request().method() === method && new URL(r.url()).pathname === '/_emdash/api' + path
async function open(page, path, check = true) {
  const lock = page.waitForResponse(matches(path + '/lock', 'POST'), { timeout: 50000 })
  await page.goto('/_emdash/admin' + path + '?locale=zh-TW')
  const acquired = await lock
  assert.equal(acquired.status(), 200)
  if (check) assert.equal((await acquired.json()).data.heldByCaller, true)
  if (path.startsWith('/content/products/')) await page.locator('[data-cl-section=basic]').waitFor()
  else await page.locator('[data-cl-version]').filter({ hasText: '載入版本' }).waitFor()
  assert.equal(await page.locator('[data-cl-translation]').count(), 0)
  await page.waitForTimeout(340)
}
async function edit(page, path, key, value) {
  const pending = page.waitForResponse(matches(path, 'PUT'))
  await page.locator('#field-' + key).fill(value)
  await page.keyboard.press('Control+s')
  const r = await pending
  const answer = await r.json()
  await page.waitForTimeout(380)
  return [r.status(), answer.error?.code || 'OK']
}
async function forms() {
  const cases = [['products', 'product-89', 'rank'], ['product_categories', 'nervous', 'rank'], ['news_categories', 'shipping', 'rank'],
    ['news', 'article-2512', 'title_zh'], ['site_settings', 'global', 'title_zh'], ['homepages', null, 'heading_zh'], ['site_pages', null, 'title_zh']]
  for (const [collection, slug, field] of cases) {
    const base = '/content/' + collection
    const entry = slug ? (await api(base + '/' + slug)).item : (await api(base + '?limit=10')).items.find(x => x.status === 'published' && !x.draftRevisionId)
    const path = base + '/' + entry.id
    await open(admin, path)
    const value = field === 'rank' ? '8765' : 'ReviewForm' + collection
    const status = await edit(admin, path, field, value)
    assert.deepEqual(status, [200, 'OK'], collection + ' ' + status)
    const saved = await api(path)
    assert.equal(String(saved.item.data[field]), value)
    assert.equal(saved.item.liveRevisionId, entry.liveRevisionId)
    assert.ok(saved.item.draftRevisionId)
    if (collection === 'products') await admin.getByRole('button', { name:'捨棄變更', exact:true }).waitFor()
    else await admin.locator('[data-cl-action=review-discard]').waitFor()
    report.cases.push({ collection, status, snapshot: saved.item.version, publishedUnchanged: true })
    console.log(collection, status)
    save()
  }
}
async function takeover(auth) {
  const initial = await api('/content/products/product-70')
  const path = '/content/products/' + initial.item.id
  const state = report.locks
  await open(admin, path)
  await open(editor, path, false)
  await editor.getByRole('button', { name: /以唯讀模式開啟|Open read-only/ }).first().press('Enter')
  const take = editor.getByRole('button', { name: /接手編輯|Take over/ }).first()
  await take.waitFor()
  state.readOnly = !await editor.locator('#field-rank').isEditable()
  const lock = editor.waitForResponse(matches(path + '/lock', 'POST'))
  await take.press('Enter')
  state.held = (await (await lock).json()).data.heldByCaller
  await take.waitFor({ state: 'hidden' })
  assert.ok(state.readOnly && state.held)
  state.editorWrite = await edit(editor, path, 'rank', '9234')
  assert.deepEqual(state.editorWrite, [200, 'OK'])
  const winner = await api(path)
  assert.equal(winner.item.data.rank, 9234)
  assert.equal(winner.item.liveRevisionId, initial.item.liveRevisionId)
  await assert.rejects(api(path, 'PUT', { _rev: winner._rev, data: { rank: 777 } }), error => {
    state.adminDirect = [error.status, error.message.match(/"code":"(\w+)"/)?.[1]]
    return error.status === 409 && error.message.includes('ENTRY_LOCKED')
  })
  if (await admin.locator('#field-rank').isEditable()) {
    state.adminForm = await edit(admin, path, 'rank', '888')
    assert.deepEqual(state.adminForm, [409, 'ENTRY_LOCKED'])
    await admin.locator('[data-cl-conflict=ENTRY_LOCKED]').waitFor()
  }
  await admin.keyboard.press('Control+s')
  await admin.waitForTimeout(2400)
  state.adminReadOnly = !await admin.locator('#field-rank').isEditable()
  assert.equal(state.adminReadOnly, true)
  assert.equal((await api(path))._rev, winner._rev)
  state.winnerPreserved = true
  await auth('/auth/logout', {})
}
try {
  await seedMenus(api)
  await api('/auth/me', 'POST', { action: 'dismissWelcome' })
  await admin.goto('/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin/content/products')
  await admin.locator('tbody tr').first().waitFor({ timeout: 80000 })
  await forms()
  await takeover(await editorLogin(other))
  console.log('takeover', report.locks)
  save()
  report.complete = true
} catch (error) {
  report.failure = error.message.slice(0, 270)
  throw error
} finally {
  await other.browser.close()
  await browser.close()
  await api('/auth/logout', 'POST', {}).catch(() => {})
  report.flags = server.flags()
  await server.close()
  report.end = new Date()
  save()
}
