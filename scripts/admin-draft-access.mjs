import assert from 'node:assert/strict'
import { startFour } from './four-lab.mjs'
import { adminPage, localBrowser } from './browser.mjs'
import { editorSession } from './d1-rights-auth.mjs'

// Use separate labs so an editor lock cannot mask the role under test.
const admin = process.argv[2] === 'admin'
const { api, origin, server, project } = await startFour('rights', admin ? 4662 : 4660, {
  version: 'backup-4b/interactive', settings: true, medicine: true,
})
console.log(project.id, admin ? 'admin' : 'editor')
let account
try {
  account = admin ? await localBrowser(origin) : await editorSession(origin, api)
  const page = account.page
  const mutations = [], errors = []
  const L = (s) => page.locator(s)
  if (admin) {
    await api('/auth/me', 'POST', { action: 'dismissWelcome' })
    await adminPage(page)
  } else {
    await account.request('/auth/me', 'POST', { action: 'dismissWelcome' })
    await page.goto('/_emdash/admin')
    await L('a[href*="products"]').first().waitFor({ timeout: 60000 })
  }
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (path.includes('/content/') && !path.includes('/lock') && !['GET', 'HEAD'].includes(r.method()))
      mutations.push([r.method(), path])
  })
  page.on('pageerror', (e) => errors.push(e.message))
  for (const [key, slug] of [
    ['site_settings', 'global'], ['news_categories', 'products'], ['product_categories', 'errr'],
  ]) {
    const base = '/content/' + key + '/'
    const path = base + (await api(base + slug)).item.id
    const before = await api(path)
    const title = '草稿測試 ' + key
    await api(path, 'PUT', { _rev: before._rev, data: { title_zh: title } })
    const draft = await api(path)
    assert(draft.item.draftRevisionId)
    assert.equal(draft.item.liveRevisionId, before.item.liveRevisionId)
    for (const width of [390, 1440]) {
      const label = key + '-' + width
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      const snap = (step) => page.screenshot({
        path: 'evidence/4d/' + project.id + '-' + label + '-' + step + '.png', animations: 'disabled',
      })
      const url = '/_emdash/admin' + path + '?locale=zh-TW'
      const panel = L('form [data-sidebar=sidebar][data-side=right][data-state=expanded]').last()
      const action = (name) => panel.locator('button').filter({ hasText: name }).first()
      const discard = action(/^捨棄變更$/), schedule = action(/^排程$/)
      const hint = panel.getByText('已可立即發佈，或排程稍後發佈', { exact: true })
      const publish = L('[data-emdash-editor-bar] button').filter({ hasText: '發佈變更' }).first()
      async function open() {
        await page.goto(url)
        await L('[data-cl-translation][data-compared=true]').first().waitFor({state:'attached'})
        await L('form [data-cl-live][href]').first().waitFor({ state: 'attached' })
        if (!admin) {
          await L('[data-cl-read-only]').getByText(/僅供檢視/).waitFor()
          if (key === 'site_settings') {
            await page.getByRole('button', { name: '預覽效果' }).click()
            const preview = L('[data-cl-preview]')
            await preview.locator('b').filter({ hasText: title }).waitFor()
            await snap('preview')
            await preview.getByText('關閉').click()
          }
          const [live] = await Promise.all([
            page.waitForEvent('popup'), L('form [data-cl-live][href]:visible').first().click(),
          ])
          await live.waitForLoadState('domcontentloaded')
          assert.equal(await live.evaluate(() => performance.getEntriesByType('navigation')[0].responseStatus), 200)
          assert(!(await live.locator('body').innerText()).includes(title))
          await live.close()
          console.log(label, 'public content only')
        }
        if (width === 390) await L('[data-emdash-editor-bar] button[aria-label="Show settings"]').click()
        await panel.waitFor()
        await discard.waitFor({ state: 'attached' })
        await schedule.waitFor({ state: 'attached' })
      }
      async function checkLocked(state) {
        assert.equal(await L('form[data-cl-editor]').getAttribute('data-cl-restricted'), state)
        for (const button of [discard, schedule, publish]) {
          assert(await button.isDisabled())
          assert(await button.isHidden())
        }
        assert.equal(await hint.count(), 1)
        assert(await hint.isHidden())
        assert(await L('#field-title_zh').isDisabled())
        assert.equal(await L('#field-title_zh').inputValue(), title)
        await page.keyboard.press('Control+s')
        assert.equal(await L('[data-cl-discard], [role=alertdialog]:visible').count(), 0)
        await snap(state)
        console.log(label, state, 'draft readable, no discard, schedule or publish')
      }
      if (admin) {
        const gate = Promise.withResolvers()
        const auth = '**/_emdash/api/auth/me'
        await page.route(auth, async (route) => {
          const r = route.request()
          if (r.method() !== 'GET' || r.headers()['x-emdash-request'] !== '1' || !await L('form[data-cl-editor]').count())
            return route.continue()
          await gate.promise
          return width === 390 ? route.fulfill({ status: 503, json: { success: false } }) : route.continue()
        })
        try {
          await open()
          await checkLocked('loading')
        } finally {
          gate.resolve()
        }
        if (width === 390) {
          await L('[data-cl-read-only]').getByText(/無法確認權限/).waitFor()
          await checkLocked('view')
          await page.unroute(auth)
          await open()
        } else {
          await L('form[data-cl-restricted]').waitFor({ state: 'detached' })
          await page.unroute(auth)
        }
        await discard.waitFor()
        assert(await hint.isVisible())
        assert(await publish.isEnabled())
        await discard.click()
        await L('[data-cl-action=confirm-discard]').waitFor()
        await snap('discard')
        await L('[data-cl-action=cancel-discard]').click()
        await schedule.click()
        await L('input[aria-label=小時]').waitFor()
        await snap('schedule')
        await page.keyboard.press('Escape')
        console.log(label, 'admin restored, discard and schedule cancelled')
      } else {
        await open()
        await checkLocked('view')
        await panel.locator('[data-cl-date-toggle]').click()
        const date = panel.locator('[data-settings-field=publishedAt] button')
        await date.first().waitFor()
        assert(await date.first().isDisabled())
        await action(/^修訂版本$/).click()
        await panel.getByText('目前版本', { exact: true }).last().waitFor()
        await snap('versions')
        await panel.locator('button:visible').filter({ hasText: /Dev Admin/ }).last().click()
        await L('.emdash-revision-bar [data-cl-history-note]').waitFor()
        await snap('compare')
        console.log(label, 'publication date and revision comparison readable')
      }
      const after = await api(path)
      assert.equal(after._rev, draft._rev)
      assert.equal(after.item.draftRevisionId, draft.item.draftRevisionId)
      assert.equal(after.item.liveRevisionId, draft.item.liveRevisionId)
      assert.deepEqual(mutations, [])
      assert.deepEqual(errors, [])
    }
  }
} finally {
  if (admin) await account?.browser.close()
  else await account?.close()
  await server.close()
}
