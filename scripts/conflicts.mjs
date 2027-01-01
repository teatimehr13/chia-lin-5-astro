// Isolated local copies only. Never pass a URL, login, or product ID on the command line.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { lab, root, startDev } from './runtime.mjs'
import { base } from './local.mjs'
import { adminPage, localBrowser, screenshot } from './browser.mjs'

assert.equal(process.argv.length, 2)
const started = new Date()
const project = lab('conflict')
// Allow only this test root and the installed admin stylesheet. The isolated
// copy otherwise cannot load its parent package's CSS via Vite's /@fs/ URL.
assert.equal(project.dir, resolve(root, '.local', project.id))
const config = resolve(project.dir, 'astro.config.mjs')
const allowed = [project.dir, resolve(root,'node_modules','@emdash-cms','admin','dist','styles.css')]
writeFileSync(config, readFileSync(config, 'utf8').replace('server: { watch:', 'server: { fs: { allow: ' + JSON.stringify(allowed) + ' }, watch:'))
const { server, api, ids, origin } = await startDev(project, 4617)
const id = ids.products['70']
const path = base + '/' + id
const screen = '/_emdash/admin' + path + '?locale=zh-TW'
const endpoint = origin + '/_emdash/api' + path
const report = {
  started, run: project.id, origin, product: '70', mode: 'chia-lin-product-editor',
  pluginSha256: Object.fromEntries(readdirSync(resolve(project.dir, 'src/admin2a')).map(file =>
    [file, createHash('sha256').update(readFileSync(resolve(project.dir, 'src/admin2a', file))).digest('hex')])),
  styles: [], direct: {}, cases: [], locks: {}, liveUnchanged: {}, complete: false
}
const save = () => writeFileSync(new URL('../evidence/conflicts.json', import.meta.url), JSON.stringify(report, null, 2) + '\n')
const field = (page, lang) => page.locator('#field-title_' + lang)
const section = (page, key) => page.locator('[data-cl-section="' + key + '"]')
const title = data => ({ zh: data.title_zh, en: data.title_en })
const visible = async locator => {
  if (!await locator.isVisible()) return false
  return locator.evaluate(el => {
    const { top, bottom, left, right } = el.getBoundingClientRect()
    const x = (left + right) / 2, y = (top + bottom) / 2
    return !!el.contains(document.elementFromPoint(x, y))
  })
}
const eventIs = (method, suffix = '') => r => r.request().method() === method && r.url().split('?')[0] === endpoint + suffix
function styles(context) {
  context.on('response', response => {
    if (response.request().resourceType() !== 'stylesheet') return
    const url = new URL(response.url())
    assert.equal(url.origin, origin)
    const row = { file: url.pathname.split('/').pop(), viaFs: url.pathname.startsWith('/@fs/'),
      status: response.status(), type: response.headers()['content-type'] }
    report.styles.push(row)
    if (report.styles.length === 1) console.log('First stylesheet', row)
  })
}
const get = async () => {
  const doc = await api(path)
  assert.ok(doc._rev && doc.item.id === id && doc.item.slug === 'product-70' && doc.item.data.code === '70')
  return doc
}
async function write(body) {
  try {
    await api(path, 'PUT', body)
    return { status: api.trace.at(-1).status }
  } catch (error) {
    if (!error.status) throw error
    return { status: error.status, code: error.message.match(/"code":"(\w+)"/)?.[1] }
  }
}
const revision = doc => ({ version: doc.item.version, ...title(doc.item.data) })
let initial
async function checkLive(stage) {
  const { items } = await api(base + '?status=published&locale=zh-TW&limit=50')
  const live = items.find(row => row.id === id)
  report.liveUnchanged[stage] = !!live && live.slug === 'product-70' && isDeepStrictEqual(title(live.data), title(initial.item.data))
}
async function direct() {
  const old = initial
  const row = report.direct
  row.before = revision(old)
  row.first = await write({ _rev: old._rev, data: { title_zh: '測試 API 中文新值' } })
  const next = await get()
  row.firstRead = revision(next)
  row.revisionChanged = old._rev !== next._rev
  row.stale = await write({ _rev: old._rev, data: { title_zh: old.item.data.title_zh, title_en: 'STALE API' } })
  const after = await get()
  row.after = revision(after)
  row.noChange = next._rev === after._rev && isDeepStrictEqual(after.item.data, next.item.data)
  await checkLive('direct')
  save()
  // The isolated copy's first draft was made solely by this function.
  await api(path + '/discard-draft', 'POST', { _rev: after._rev })
  assert.deepEqual(title((await get()).item.data), title(initial.item.data))
}

// Wait for the server's lock decision; don't infer it from an enabled input alone.
async function open(page) {
  page.setDefaultTimeout(16000)
  const lock = page.waitForResponse(eventIs('POST', '/lock'), { timeout: 35000 })
  await page.goto(screen)
  const res = await lock
  const { data } = await res.json()
  await page.locator('#field-code').waitFor()
  await section(page, 'basic').waitFor()
  assert.equal(await page.locator('#field-code').inputValue(), '70')
  const styled = await page.evaluate(() => getComputedStyle(document.body).isolation === 'isolate')
  return { status: res.status(), enabled: data.enabled, held: data.heldByCaller, room: data.room, styled }
}
async function form(page) {
  return { zh: await field(page, 'zh').inputValue(), en: await field(page, 'en').inputValue() }
}
async function fill(page, lang, text) {
  const input = field(page, lang)
  await section(page, 'content').click()
  await page.locator('.cl-language select').selectOption(lang)
  await input.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await input.fill(text)
}
async function result(response, baseline, t) {
  const receipt = performance.now()
  const body = response.request().postDataJSON()
  const { error } = await response.json()
  return {
    status: response.status(), code: error?.code, ms: Math.round(receipt - t),
    skipRevision: body.skipRevision ?? null, sentRevision: !!body._rev,
    usedBaseline: body._rev === baseline._rev, submitted: title(body.data)
  }
}
async function saveForm(page, before, lang, text, mode) {
  const t = performance.now()
  const response = page.waitForResponse(eventIs('PUT'))
  await fill(page, lang, text)
  if (mode === 'Ctrl+S') await page.keyboard.press('Control+s')
  return result(await response, before, t)
}
const warning = page => page.locator('[data-cl-conflict="CONFLICT"]')
const anyway = page => page.locator('[data-cl-action="overwrite"]')
async function decide(page, button, accept) {
  const dialog = page.waitForEvent('dialog')
  const click = button.click()
  const prompt = await dialog
  if (accept) await prompt.accept()
  else await prompt.dismiss()
  await click
  assert.equal(prompt.type(), 'confirm')
  assert.match(prompt.message(), /整筆商品覆寫/)
  return { prompt: prompt.message(), accepted: accept }
}

async function newForm(context) {
  const page = await context.newPage()
  const row = report.newForm = { writes: 0, tabs: {} }
  try {
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/_emdash/api/content/products') row.writes++
    })
    await page.goto('/_emdash/admin/content/products/new?locale=zh-TW')
    await section(page, 'basic').waitFor()
    await fill(page, 'en', 'UNSAVED')
    for (const lang of ['zh','en']) for (const key of ['basic','images','content','packaging']) {
      await page.locator('.cl-language select').selectOption(lang)
      await section(page, key).click()
      row.tabs[lang+key] = await page.locator('[data-editorial-field]:visible').evaluateAll(nodes =>
        nodes.map(el => el.dataset.editorialField))
    }
    assert.equal(await page.locator('[data-cl-section]').count(),4)
    assert.equal(new Set(Object.values(row.tabs).flat()).size,21)
    for (const lang of ['zh','en']) assert.deepEqual(row.tabs[lang+'packaging'], ['specification_'+lang])
    assert.equal(await page.locator('[data-editorial-field]').count(), 29)
    await section(page, 'content').click()
    row.draftRetained = (await form(page)).en === 'UNSAVED'
    assert.ok(row.draftRetained && !await page.locator('#field-code').isVisible())
    row.invalidNativeForm = await field(page, 'en').evaluate(el => !el.form.checkValidity())
    row.requiredRevealed = await page.locator('#field-code').isVisible()
    assert.ok(row.invalidNativeForm && row.requiredRevealed)
    await section(page, 'basic').click()
    await section(page, 'basic').press('ArrowRight')
    row.arrowSwitch = await section(page, 'images').getAttribute('aria-selected') === 'true'
    assert.ok(row.arrowSwitch)
    // Simulate one DOM marker changing on an upgrade. Never submit this form.
    await page.locator('[data-editorial-field="rank"]').evaluate(el => el.removeAttribute('data-editorial-field'))
    await section(page, 'basic').waitFor({ state: 'detached' })
    row.fallback = (await field(page, 'en').isVisible()) && (await field(page, 'zh').isVisible()) &&
      (await page.locator('#field-code').isVisible()) && (await form(page)).en === 'UNSAVED'
    assert.ok(row.fallback)
    assert.equal(row.writes, 0)
  } finally {
    await page.close()
    save()
  }
}

async function twoTabs(context, overlap) {
  const a = await context.newPage()
  const b = await context.newPage()
  const name = overlap ? 'auto' : 'manual'
  const before = await get()
  const row = {
    staleMode: overlap ? 'autosave' : 'Ctrl+S', firstMode: overlap ? 'Ctrl+S' : 'autosave',
    firstField: 'title_zh', staleField: 'title_en', baseline: revision(before),
    overlap: overlap ? 'Held the unmodified autosave PUT in the browser until the manual write was read back.' : 'The manual edit began after autosave was read back.'
  }
  report.cases.push(row)
  let release
  try {
    row.locks = [await open(a), await open(b)]
    row.forms = [await form(a), await form(b)]
    const baseline = title(before.item.data)
    assert.deepEqual(row.forms, [baseline, baseline])
    const newZh = overlap ? '測試甲 手動儲存' : '測試甲 自動儲存'
    const newEn = overlap ? 'TEST B autosave' : 'TEST B manual'
    let count = 0
    b.on('request', req => {
      if (req.method() === 'PUT' && req.url().split('?')[0] === endpoint) count++
    })
    let pending
    if (overlap) {
      // Delay exactly one real browser autosave without modifying any request/response.
      const held = new Promise(resolve => { release = resolve })
      await b.route(url => url.origin + url.pathname === endpoint, async route => {
        if (route.request().method() === 'PUT') await held
        await route.fallback()
      })
      const sent = b.waitForRequest(req => req.method() === 'PUT' && req.url().split('?')[0] === endpoint)
      const t = performance.now()
      pending = saveForm(b, before, 'en', newEn, 'autosave')
      pending.catch(() => {})
      await sent
      row.autosaveReadyMs = Math.round(performance.now() - t)
    }
    row.first = await saveForm(a, before, 'zh', newZh, row.firstMode)
    const latest = await get()
    row.firstRead = revision(latest)
    row.newValueReadBack = latest.item.data.title_zh === newZh
    release?.()
    row.stale = await (pending ?? saveForm(b, before, 'en', newEn, row.staleMode))
    const after = await get()
    row.after = revision(after)
    row.latestUntouched = latest._rev === after._rev && isDeepStrictEqual(latest.item.data, after.item.data)
    await b.waitForTimeout(550)
    row.warningRendered = await warning(b).isVisible()
    row.warningInViewport = await visible(warning(b))
    row.confirmationInViewport = await visible(anyway(b))
    await screenshot(b, 'conflict-' + name + '-viewport')
    save()
    assert.equal(row.first.status, 200)
    assert.equal(row.stale.status, 409)
    assert.equal(row.stale.code, 'CONFLICT')
    assert.ok(row.newValueReadBack && row.latestUntouched && row.warningInViewport && row.confirmationInViewport)
    row.stillInEnglish = await section(b, 'content').getAttribute('aria-selected') === 'true' && await b.locator('.cl-language select').inputValue()==='en'
    assert.ok(row.stillInEnglish)
    // Keep editing after the 409 to exercise autosave's scheduling effect.
    await field(b, 'en').fill(newEn + ' changed')
    await field(b, 'en').fill(newEn)
    await b.waitForTimeout(2600)
    row.staleWritesBeforeRetry = count
    row.noBackgroundOverwrite = (await get())._rev === latest._rev
    // Separate from native autosave, test the request gate with a fresh revision.
    row.syntheticAutosaveBlocked = await b.evaluate(async ({ endpoint, rev }) => {
      try {
        await fetch(endpoint, {
          method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-EmDash-Request': '1' },
          body: JSON.stringify({ data: { title_en: 'TEST unconfirmed retry' }, _rev: rev, skipRevision: true })
        })
        return false
      } catch (error) {
        return error.message.includes('已暫停儲存')
      }
    }, { endpoint, rev: latest._rev })
    assert.ok(row.syntheticAutosaveBlocked)
    for (const key of ['Control+s', 'Control+s', 'Meta+s']) await b.keyboard.press(key)
    await b.locator('[data-emdash-editor-canvas]').evaluate(el => el.closest('form').requestSubmit())
    await b.waitForTimeout(600)
    row.staleWritesAfterRepeatedShortcutsAndSubmit = count
    row.afterRetry = revision(await get())
    row.noShortcutOverwrite = (await get())._rev === latest._rev
    const native = b.getByRole('button', { name: /仍要儲存|Save anyway/ }).first()
    row.cancel = await decide(b, overlap ? native : anyway(b), false)
    row.cancel.source = overlap ? 'native Save anyway' : 'visible conflict notice'
    await b.keyboard.press('Control+s')
    await b.waitForTimeout(2600)
    row.staleWritesAfterCancel = count
    row.cancelRetained = (await get())._rev === latest._rev && (await form(b)).en === newEn && await visible(warning(b))
    await screenshot(b, 'conflict-' + name + '-cancel')
    save()
    assert.ok(row.noBackgroundOverwrite && row.noShortcutOverwrite && row.cancelRetained)
    assert.equal(count, 1)
    if (overlap) {
      const t = performance.now()
      const retry = b.waitForResponse(eventIs('PUT'))
      row.confirm = await decide(b, anyway(b), true)
      row.explicitPut = await result(await retry, latest, t)
      await warning(b).waitFor({ state: 'hidden' })
      const final = await get()
      row.afterConfirmation = revision(final)
      row.replacedEntireDraft = final.item.data.title_zh === baseline.zh && final.item.data.title_en === newEn
      assert.ok(row.replacedEntireDraft && row.explicitPut.usedBaseline)
      assert.equal(count, 2)
    } else {
      // A third version arrived after the prompt was shown. The confirmed
      // attempt must still carry the previously recovered _rev and fail closed.
      row.thirdWrite = await write({ _rev: latest._rev, data: { title_zh: '測試甲 再次更新' } })
      const third = await get()
      assert.notEqual(third._rev, latest._rev)
      const t = performance.now()
      const response = b.waitForResponse(eventIs('PUT'))
      row.confirmBeforeThirdRead = await decide(b, anyway(b), true)
      row.secondConflict = await result(await response, latest, t)
      await b.waitForTimeout(500)
      await b.keyboard.press('Control+s')
      await b.waitForTimeout(2300)
      row.thirdRetained = (await get())._rev === third._rev && await visible(warning(b))
      assert.ok(row.secondConflict.status === 409 && row.secondConflict.usedBaseline && row.thirdRetained)
      assert.equal(count, 2)
      b.once('dialog', async dialog => {
        assert.equal(dialog.type(), 'beforeunload')
        await dialog.accept()
      })
      const reloaded = b.waitForEvent('load')
      await b.locator('[data-cl-action="reload"]').click()
      await reloaded
      await section(b, 'basic').waitFor()
      row.reloaded = await form(b)
      row.reloadedLatest = isDeepStrictEqual(row.reloaded, title(third.item.data)) && !(await warning(b).isVisible())
      assert.ok(row.reloadedLatest)
      assert.equal(count, 2)
    }
    await checkLive(name)
    save()
  } finally {
    release?.()
    await b.close()
    await a.close()
  }
}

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
  const url = invite.inviteUrl || message?.text.split(/\s+/).find(x => x.startsWith(origin + '/'))
  assert.ok(url && new URL(url).origin === origin)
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

async function locks(admin) {
  const other = await localBrowser(origin)
  const editor = other.page
  const row = report.locks
  try {
    styles(other.context)
    const editorApi = await editorLogin(other)
    const before = await get()
    row.admin = await open(admin)
    row.editor = await open(editor)
    row.roles = [50, 40]
    const readOnly = editor.getByRole('button', { name: /以唯讀模式開啟|Open read-only/ }).first()
    await readOnly.waitFor()
    await screenshot(editor, 'conflict-lock-dialog')
    await readOnly.press('Enter')
    const takeover = editor.getByRole('button', { name: /接手編輯|Take over/ }).first()
    await takeover.waitFor()
    row.readOnly = !(await field(editor, 'en').isEditable())
    await screenshot(editor, 'conflict-readonly')
    const lock = editor.waitForResponse(eventIs('POST', '/lock'))
    await takeover.press('Enter')
    const response = await lock
    row.takeover = { status: response.status(), held: (await response.json()).data.heldByCaller }
    await takeover.waitFor({ state: 'hidden' })
    row.editableAfterTakeover = await field(editor, 'en').isEditable()
    row.editorSave = await saveForm(editor, before, 'en', 'TEST Editor after takeover', 'Ctrl+S')
    const next = await get()
    row.editorRead = revision(next)
    row.adminFreshApi = await write({ _rev: next._rev, data: { title_zh: '測試 管理員失去編輯權' } })
    row.adminStillEditableBeforeWrite = await field(admin, 'zh').isEditable()
    if (row.adminStillEditableBeforeWrite) {
      row.adminUi = await saveForm(admin, before, 'zh', '測試 管理員舊分頁', 'Ctrl+S')
    }
    const alert = admin.getByText(/不再持有這個內容項目的編輯權|You no longer hold this entry/).first()
    await admin.waitForTimeout(700)
    row.adminAlert = await alert.isVisible()
    row.adminAlertInViewport = await visible(alert)
    row.adminReadOnly = !await field(admin, 'zh').isEditable()
    row.lockNoticeInViewport = await visible(admin.locator('[data-cl-conflict="ENTRY_LOCKED"]'))
    row.overwriteOffered = await anyway(admin).isVisible()
    await admin.keyboard.press('Control+s')
    await screenshot(admin, 'conflict-taken')
    const after = await get()
    row.after = revision(after)
    row.editorDataRetained = after._rev === next._rev && isDeepStrictEqual(after.item.data, next.item.data)
    await checkLive('locks')
    assert.ok(row.readOnly && row.takeover.held && row.editableAfterTakeover && row.editorDataRetained)
    assert.equal(row.adminFreshApi.code, 'ENTRY_LOCKED')
    assert.ok(row.adminReadOnly && !row.overwriteOffered)
    if (row.adminUi) assert.ok(row.adminUi.code === 'ENTRY_LOCKED' && row.lockNoticeInViewport)
    await editorApi('/auth/logout', {})
  } finally {
    await other.browser.close()
    save()
  }
}

let admin
try {
  assert.equal(origin, 'http://localhost:4617')
  assert.ok(/^[A-Z0-9]{26}$/.test(id))
  initial = await get()
  console.log('Direct revision check', project.id)
  await direct()
  assert.equal(report.direct.stale.code, 'CONFLICT')
  assert.ok(report.direct.noChange)
  // Use the welcome dialog's own action before opening multiple copies of the editor.
  await api('/auth/me', 'POST', { action: 'dismissWelcome' })
  admin = await localBrowser(origin)
  styles(admin.context)
  await adminPage(admin.page)
  console.log('Unsubmitted new form, required fields and fallback')
  await newForm(admin.context)
  console.log('Simultaneous automatic and manual writes')
  await twoTabs(admin.context, true)
  console.log('Manual write after autosave')
  await twoTabs(admin.context, false)
  console.log('Second editor, read-only and takeover')
  await locks(admin.page)
  assert.ok(Object.values(report.liveUnchanged).every(Boolean))
  assert.ok(report.styles.length && report.styles.every(row => row.status === 200))
  report.complete = true
} finally {
  try {
    if (admin) await admin.browser.close()
    await api('/auth/logout', 'POST', {})
  } finally {
    await server.close()
    report.server = server.flags()
    report.ended = new Date()
    report.durationMs = report.ended - started
    save()
    console.log('Stopped isolated server. Completed:', report.complete)
  }
}
