// Local Playwright exercises the shipped SPA and an independent API client.
// All mutations stay in a fresh disposable four-lab copy.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { startFour } from './four-lab.mjs'
import { localBrowser } from './browser.mjs'
import { seedMenus } from './nav4b-seed.mjs'

const port = 4675
const report = { start: new Date(), port, steps: [], errors: [], complete: false }
const save = () => writeFileSync('evidence/4d/security-version-browser-'+project.id+'.json', JSON.stringify(report, null, 2) + '\n')
const note = (event, evidence) => { console.log(event, evidence); report.steps.push({ event, evidence }); save() }
const { server, project, origin, api } = await startFour('versionBrowser', port, { version: 'backup-4b/interactive', medicine:true })
report.copy = project.id
assert.equal(origin, 'http://localhost:' + port)
const { browser, page: a, context } = await localBrowser(origin)
const b = await context.newPage()
report.chrome = browser.version()
for (const page of [a, b]) {
  page.setDefaultTimeout(24000)
  page.on('pageerror', error => report.errors.push(error.message.slice(0, 150)))
  page.on('dialog', async d => {
    if (d.type() === 'beforeunload') await d.accept()
    else if (d.type() === 'confirm') { report.cancel = true; await d.dismiss() }
    else await d.dismiss()
  })
}
const chosen = (page, key) => page.locator('[data-cl-action=' + key + ']')
const open = async (page, path) => {
  await page.goto('/_emdash/admin' + path + '?locale=zh-TW')
  await page.locator('[data-cl-translation][data-compared=true]').waitFor({state:'attached',timeout: 50000 })
  await page.locator('form[data-cl-editor]').waitFor()
  assert.equal(await page.locator('[data-cl-version]').count(),0)
  await page.waitForTimeout(420)
}
const matches = (method, path) => response => response.request().method() === method && new URL(response.url()).pathname === '/_emdash/api' + path
const request = async (page, path, method, action, status, rev) => {
  const [response] = await Promise.all([page.waitForResponse(matches(method, path)), action()])
  const data = await response.json()
  assert.equal(response.status(), status, path + ' ' + JSON.stringify(data.error))
  if (rev) assert.equal(response.request().postDataJSON()._rev, rev)
  await page.waitForTimeout(360)
  return data
}
const fill = (page, field, value) => page.locator('#field-' + field).fill(value)
const stage = (page, path, field, value, status, rev, autosave = false) => request(page, path, 'PUT', async () => {
  await fill(page, field, value)
  if (!autosave) await page.keyboard.press('Control+s')
}, status, rev)
const activate = (page, key) => page.locator('[data-cl-section=' + key + ']').click()
const warning = page => page.locator('[data-cl-conflict=CONFLICT]')
const shot = (page, name) => page.screenshot({
  path: 'evidence/4d/security-version-' + name + '-' + project.id + '.png', animations: 'disabled',
  mask: [page.getByText(/^(?:Dev Admin|dev@emdash\.local)$/)]
})
const index = async (locale = '') => {
  const r = await fetch(origin + locale + '/index.json')
  assert.equal(r.status, 200)
  return r.json()
}
const publishButton = page => page.getByRole('button', { name: /^(發佈變更|Publish changes)$/ }).first()
const publishConfirm = page => page.locator('[data-confirm-action]').click()

async function oldList() {
  const ids = []
  for (const slug of ['article-2512', 'article-2516']) {
    const { item } = await api('/content/news/' + slug)
    ids.push('/content/news/' + item.id)
  }
  const old = []
  for (const path of ids) old.push(await api(path))
  await a.goto('/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin/content/news')
  await a.locator('tbody tr').first().waitFor({ timeout: 75000 })
  await a.locator('table[data-cl-protected]').waitFor()
  await a.locator('tbody tr').filter({hasText:old[1].item.data.title_zh}).first().waitFor()
  const checkboxCell='table[data-cl-protected] :is(th,td):first-child:has([role="checkbox"],input[type="checkbox"])'
  assert.ok(await a.locator(checkboxCell).count()>=3)
  assert.equal(await a.getByRole('checkbox').and(a.locator('table *')).count(),0)
  note('reviewed list excludes unsupported bulk selectors',await a.locator(checkboxCell).count())
  // Simulate stylesheet removal and operate the original UI. Keep the real
  // requests, refusals and reads below even when normally not reachable.
  await a.addStyleTag({content:checkboxCell+'{display:table-cell!important}'})
  // With the editor unmounted and referrer information removed, even a
  // freshly read token must not turn an unreviewed browser action into a save.
  const guard = await a.evaluate(async ({path, _rev}) => {
    const r = await fetch('/_emdash/api' + path, { method:'PUT', referrerPolicy:'no-referrer',
      headers:{'Content-Type':'application/json','X-EmDash-Request':'1'},
      body:JSON.stringify({_rev, data:{title_zh:'Missing form guard'}}) })
    return [r.status,(await r.json()).error?.code]
  }, {path:ids[0], _rev:old[0]._rev})
  assert.deepEqual(guard,[428,'EDITOR_UNAVAILABLE'])
  assert.equal((await api(ids[0]))._rev === old[0]._rev, true)
  note('browser without referrer or mounted editor cannot submit latest version', guard)
  const selectRows = async () => {
    for (const [i, path] of ids.entries()) {
      const row = a.locator('tbody tr').filter({ hasText: old[i].item.data.title_zh }).first()
      const choice = row.getByRole('checkbox').first()
      if (!await choice.isChecked()) await choice.click()
    }
  }
  await selectRows()
  const fresh = []
  for (const [i, path] of ids.entries()) {
    await api(path, 'PUT', { _rev: old[i]._rev, data: { title_zh: 'PendingList' + i } })
    fresh.push(await api(path))
  }
  const attempts = []
  for (const [verb, label] of [['publish', '發佈'], ['unpublish', '設為草稿']]) {
    await selectRows()
    await a.getByRole('button', { name: label, exact: true }).first().click()
    const replies = ids.map(path => a.waitForResponse(matches('POST', path + '/' + verb)))
    await publishConfirm(a)
    for (const response of await Promise.all(replies)) {
      attempts.push([verb, response.status(), (await response.json()).error?.code])
      assert.equal(response.status(), 428)
    }
    await a.waitForTimeout(500)
    for (const [i, path] of ids.entries()) {
      const after = await api(path)
      assert.equal(after._rev, fresh[i]._rev)
      assert.equal(after.item.liveRevisionId, old[i].item.liveRevisionId)
      assert.equal(after.item.draftRevisionId, fresh[i].item.draftRevisionId)
    }
  }
  assert.ok(!(await (await fetch(origin + '/news/')).text()).includes('PendingList'))
  note('two older list selections, native bulk publish and unpublish', attempts)
  for (const [i, path] of ids.entries()) await api(path + '/discard-draft', 'POST', { _rev: fresh[i]._rev })
}

async function correctable() {
  const { item, _rev } = await api('/content/news/article-2512')
  const path = '/content/news/' + item.id
  await open(a, path)
  const status = await a.evaluate(async ({ path, _rev }) => {
    const response = await fetch('/_emdash/api' + path, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-EmDash-Request': '1' },
      body: JSON.stringify({ _rev, data: { topic_key: 'missing-topic-local' } })
    })
    return [response.status, (await response.json()).error?.code]
  }, { path, _rev })
  assert.deepEqual(status, [409, 'TOPIC_UNAVAILABLE'])
  assert.equal(await a.locator('[data-cl-conflict]').count(), 0)
  const reply = await stage(a, path, 'title_zh', 'CorrectedTitle', 200, _rev)
  const saved = await api(path)
  assert.equal(saved.item.data.title_zh, 'CorrectedTitle')
  assert.equal(saved._rev, reply.data._rev)
  assert.equal(saved.item.liveRevisionId, item.liveRevisionId)
  note('correctable business 409 followed by valid native save', [status, 200])
}

async function revisions() {
  const first = await api('/content/products/product-70')
  const path = '/content/products/' + first.item.id
  const publicBefore = await index()
  const pendingNews = await api('/content/news/article-2729')
  const load = page => open(page, path)
  await load(a)
  await load(b)
  let attempts = 0
  b.on('response', response => { if (matches('PUT', path)(response)) attempts++ })
  await stage(a, path, 'rank', '0', 200, first._rev)
  const winner = await api(path)
  assert.equal(winner.item.data.rank, 0)
  await activate(b, 'content')
  await b.locator('.cl-language select').selectOption('en')
  const stale = await stage(b, path, 'title_en', 'StaleManual', 409, first._rev)
  assert.equal(stale.error.code, 'CONFLICT')
  await warning(b).waitFor()
  await shot(b, 'conflict')
  await fill(b, 'title_en', 'StaleManualRetained')
  for (const key of ['Control+s', 'Control+s', 'Meta+s']) await b.keyboard.press(key)
  await b.locator('[data-emdash-editor-canvas]').evaluate(el => el.closest('form').requestSubmit())
  const nativeAction='[data-emdash-editor-canvas] fieldset > [role="alert"] button'
  const suppressed=b.locator(nativeAction).filter({hasText:/仍要儲存|Save anyway/}).first()
  await suppressed.waitFor({state:'attached'})
  assert.equal(await suppressed.isVisible(),false)
  note('native overwrite action hidden on conflict',true)
  await b.addStyleTag({content:nativeAction+'{display:inline-flex!important}'})
  const anyway = b.getByRole('button', { name: /仍要儲存|Save anyway/ }).first()
  await anyway.click()
  await chosen(b, 'reload').click()
  assert.equal(report.cancel, true)
  assert.equal(await b.locator('#field-title_en').inputValue(), 'StaleManualRetained')
  const blocked = await b.evaluate(async ({ path, _rev }) => {
    const results = []
    for (const action of ['', '/publish', '/unpublish', '/discard-draft']) {
      try {
        await fetch('/_emdash/api' + path + action, {
          method: action ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json', 'X-EmDash-Request': '1' },
          body: JSON.stringify({ _rev, data: { title_en: 'StaleRecovery' }, skipRevision: true })
        })
        results.push(false)
      } catch (error) { results.push(error.message.includes('已暫停儲存')) }
    }
    return results
  }, { path, _rev: winner._rev })
  assert.ok(blocked.every(Boolean))
  await b.waitForTimeout(2700)
  assert.equal(attempts, 1)
  assert.equal((await api(path))._rev, winner._rev)
  assert.deepEqual(await index(), publicBefore)
  note('stale form, keyboard, submit, native Save anyway, cancel, background and refreshed token blocked', { attempts, blocked })
  await stage(a, path, 'rank', '2', 200, winner._rev, true)
  const third = await api(path)
  await b.keyboard.press('Control+s')
  await b.waitForTimeout(2300)
  assert.equal(attempts, 1)
  assert.equal((await api(path))._rev, third._rev)
  assert.equal(third.item.data.rank, 2)
  await load(b)
  await b.locator('[data-cl-advanced] button').click()
  await fill(b, 'seo_title_zh', 'Review this draft')
  await stage(b, path, 'rank', '3', 200, third._rev)
  const fourth = await api(path)
  assert.equal(fourth.item.data.rank, 3)
  assert.deepEqual(fourth.item.data.related, third.item.data.related)
  const failedAuto = await stage(a, path, 'rank', '4', 409, third._rev, true)
  assert.equal(failedAuto.error.code, 'CONFLICT')
  await warning(a).waitFor()
  await a.keyboard.press('Control+s')
  await a.waitForTimeout(2500)
  assert.equal((await api(path))._rev, fourth._rev)
  note('third version retained, explicit reload and new save, stale autosave refused', [third.item.version, fourth.item.version, failedAuto.error.code])
  const discard = b.getByRole('button', { name: '捨棄變更', exact: true })
  await discard.click()
  const summary = await b.locator('[data-cl-discard]').innerText()
  assert.ok(summary.includes('Review this draft'))
  note('draft summary includes manual SEO without changing relations',true)
  await shot(b, 'discard')
  await chosen(b, 'cancel-discard').click()
  assert.equal((await api(path))._rev, fourth._rev)
  await discard.click()
  await api(path, 'PUT', { _rev: fourth._rev, data: { rank: 5 } })
  const fifth = await api(path)
  await request(b, path + '/discard-draft', 'POST', () => chosen(b, 'confirm-discard').click(), 409, fourth._rev)
  await warning(b).waitFor()
  assert.equal((await api(path))._rev, fifth._rev)
  await load(b)
  await discard.click()
  await request(b, path + '/discard-draft', 'POST', () => chosen(b, 'confirm-discard').click(), 200, fifth._rev)
  const cleared = await api(path)
  assert.equal(cleared.item.draftRevisionId, null)
  assert.equal(cleared.item.liveRevisionId, first.item.liveRevisionId)
  assert.deepEqual(cleared.item.data, first.item.data)
  assert.deepEqual(await index(), publicBefore)
  note('confirmed discard uses displayed revision, not a reread', ['cancel', 409, 200])
  await load(a)
  await stage(a, path, 'rank', '2', 200, cleared._rev)
  const reviewed = await api(path)
  await publishButton(a).click()
  await api(path, 'PUT', { _rev: reviewed._rev, data: { rank: 0 } })
  const latest = await api(path)
  await request(a, path + '/publish', 'POST', () => publishConfirm(a), 409, reviewed._rev)
  await warning(a).waitFor()
  assert.equal((await api(path))._rev, latest._rev)
  assert.deepEqual(await index(), publicBefore)
  await load(a)
  await publishButton(a).click()
  await request(a, path + '/publish', 'POST', () => publishConfirm(a), 200, latest._rev)
  const final = await api(path)
  assert.equal(final.item.liveRevisionId, latest.item.draftRevisionId)
  assert.equal(final.item.draftRevisionId, null)
  assert.equal((await index())[0].code, '70')
  assert.equal((await index('/en'))[0].code, '70')
  assert.equal((await api('/content/news/article-2729'))._rev, pendingNews._rev)
  note('stale publish denied, rereview succeeds in both locales, existing news draft preserved', [409, 200])
  // The server really commits. Only the browser receives a simulated 500.
  // Don't let the next keystroke silently turn an uncertain result into a second write.
  await load(a)
  await stage(a, path, 'rank', '9', 200, final._rev)
  const reviewedAgain=await api(path)
  let actual
  await a.route(url=>url.pathname==='/_emdash/api'+path+'/publish',async route=>{
    actual=(await route.fetch()).status()
    await route.fulfill({status:500,json:{success:false,error:{code:'TEST_RESPONSE_LOST',message:'回應測試'}}})
  },{times:1})
  await publishButton(a).click()
  await request(a,path+'/publish','POST',()=>publishConfirm(a),500,reviewedAgain._rev)
  assert.equal(actual,200)
  const unknown=a.locator('[data-cl-conflict=RESULT_UNKNOWN]')
  await unknown.waitFor()
  assert.match(await unknown.innerText(),/可能已發布/)
  await shot(a,'unknown')
  const committed=await api(path)
  assert.equal(committed.item.liveRevisionId,reviewedAgain.item.draftRevisionId)
  await fill(a,'rank','10')
  await a.keyboard.press('Control+s')
  await a.waitForTimeout(2500)
  assert.equal((await api(path))._rev,committed._rev)
  note('response lost after commit, editor stops on unknown result',{actual,displayed:500,protected:true})
}
try {
  await seedMenus(api)
  await api('/auth/me', 'POST', { action: 'dismissWelcome' })
  await oldList()
  await correctable()
  await revisions()
  assert.deepEqual(report.errors, [])
  report.complete = true
} catch (error) {
  report.failure = error.message.slice(0, 320)
  for (const [name, page] of [['a', a], ['b', b]]) await shot(page, 'debug-' + name).catch(() => {})
  throw error
} finally {
  await browser.close()
  await api('/auth/logout', 'POST', {}).catch(() => {})
  report.flags = server.flags()
  await server.close()
  report.end = new Date()
  save()
}
