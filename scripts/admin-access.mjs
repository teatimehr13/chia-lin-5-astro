import { startFour } from './four-lab.mjs'
import { adminPage, localBrowser } from './browser.mjs'
import { editorSession } from './d1-rights-auth.mjs'
import assert from 'node:assert/strict'

// Separate copies prevent concurrent editor locks from masking permissions.
const roles = process.argv[2] === 'roles'
const { api, origin, server, project } = await startFour('ui', roles ? 4663 : 4769)
console.log(project.id)
const { page: p, context: c, browser } = await localBrowser(origin)
const path = async (k, slug) => {
  const item = (await api('/content/' + k + '/' + slug)).item
  return '/content/' + k + '/' + item.id
}
const go = async (p, path) => {
  await p.goto('/_emdash/admin' + path + '?locale=zh-TW')
  await p.locator('[data-cl-translation][data-compared=true]').waitFor({state:'attached'})
}
const L = (s) => p.locator(s)
const view = (width, height) => p.setViewportSize({ width, height })
const wait = (t) => p.waitForTimeout(t)
const snap = async (name, page = p) =>
  page.screenshot({ path: 'evidence/4d/' + project.id + '-' + name + '.png' })
const tab = (k) => L('[data-cl-section=' + k + ']').click()
async function blockedLink(url, k, width, failure) {
  const endpoint = origin + '/_emdash/api' + url
  let pending = false
  const intercept = async (r) => {
    if (r.request().method() === 'GET' && (await L('form[data-cl-editor]').count())) {
      if (failure) return r.fulfill({ status: 503, json: { success: false } })
      pending = true
      await wait(3500)
      pending = false
    }
    await r.continue()
  }
  await p.route(endpoint, intercept)
  try {
    await p.goto('/_emdash/admin' + url + '?locale=zh-TW')
    const link = L('[data-emdash-editor-bar] a[target=_blank]').first()
    await link.waitFor()
    if (failure) await L('[data-cl-conflict]').waitFor()
    else {
      await L('[data-editorial-field]:visible').first().waitFor()
      assert(pending)
    }
    assert.equal(await link.getAttribute('href'), null)
    assert.equal(await link.getAttribute('aria-disabled'), 'true')
    const pages = c.pages().length
    const box = await link.boundingBox()
    await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await snap((failure ? 'failure-' : 'pending-') + k + '-' + width)
    assert.equal(c.pages().length, pages)
    if (!failure) await L('[data-cl-translation][data-compared=true]').waitFor({state:'attached'})
  } finally {
    await p.unroute(endpoint, intercept)
  }
  if (failure) {
    await Promise.all([p.waitForEvent('domcontentloaded'), L('[data-cl-action=reload]').click()])
    await L('[data-cl-translation][data-compared=true]').waitFor({state:'attached'})
  }
  await L('[data-cl-live][href]').first().waitFor()
  console.log('B42', k, width, failure ? 'failed then reloaded' : 'slow')
}

const errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('dialog', (d) => d.accept())
try {
  await api('/auth/me', 'POST', { action: 'dismissWelcome' })
  await adminPage(p)
  if (!roles) {
    for (const width of [1440, 390]) {
      await view(width, width === 390 ? 844 : 900)
      for (const [k, slug] of [
        ['homepages', 'home'],
        ['site_settings', 'global'],
        ['site_pages', 'pages'],
        ['news', 'article-2516'],
        ['news_categories', 'products'],
        ['product_categories', 'errr'],
        ['products', 'product-70'],
      ]) {
        const url = await path(k, slug)
        if (k === 'products') await go(p, url)
        else await blockedLink(url, k, width, width === 1440)
        if (['site_settings', 'news_categories', 'product_categories'].includes(k)) {
          const action = L('[data-emdash-editor-bar] button:visible').filter({ hasText: '取消發佈' }).first()
          await action.waitFor()
          assert(await action.isEnabled())
          if (width === 1440) assert(await L('[data-testid=content-trash-actions] button').last().isEnabled())
        }
        const link = L('[data-emdash-editor-bar] a[target=_blank]').first()
        console.log(width, k, await link.getAttribute('href'), await link.getAttribute('data-cl-live'))
        const [other] = await Promise.all([c.waitForEvent('page', { timeout: 20000 }), link.click()])
        await other.waitForLoadState('domcontentloaded')
        const title = await other.title()
        assert(!title.includes('找不到') && title.length > 0)
        assert.equal(
          await other.evaluate(() => performance.getEntriesByType('navigation')[0].responseStatus),
          200,
        )
        if (k !== 'products') assert.equal(await link.getAttribute('data-cl-live'), '')
        console.log('public', new URL(other.url()).pathname, (await other.title()).slice(0, 45))
        await snap('link' + width + k, other)
        await other.close()
      }
    }
  }
  if (!roles) {
    await view(1440, 900)
    for (const k of ['homepages', 'site_settings']) {
      const url = await path(k, k === 'homepages' ? 'home' : 'global')
      const record = await api(url)
      const data = k === 'homepages' ? { heading_zh: '歷程測試' } : { title_zh: '歷程測試' }
      await api(url, 'PUT', { _rev: record._rev, data })
    }

    for (const k of ['homepages', 'site_settings']) {
      await go(p, await path(k, k === 'homepages' ? 'home' : 'global'))
      const right = L('form [data-sidebar=sidebar]').last()
      await right.getByText('修訂版本', { exact: true }).last().click()
      await right.getByText('目前版本', { exact: true }).last().waitFor()
      await right
        .locator('button:visible')
        .filter({ hasText: /Dev Admin/ })
        .last()
        .click()
      const bar = L('.emdash-revision-bar')
      await bar.waitFor({ state: 'attached' })
      await wait(900)
      await bar.locator('[data-cl-history-note]').waitFor()
      assert.equal(await bar.getByRole('button', { name: '還原', exact: true }).count(), 0)
      assert(await bar.evaluate((e) => e.clientWidth > 200))
      console.log('B38 compare only', k)
      await snap('history-' + k)
    }
  }
  if (roles) {
    const user = await editorSession(origin, api)
    try {
      await user.request('/auth/me', 'POST', { action: 'dismissWelcome' })
      const page = user.page
      for (const method of ['GET','POST']) {
        const url = origin + '/_emdash/api/menus/header-zh' + (method === 'GET' ? '' : '/items')
        const denied = await page.context().request.fetch(url, {
          method, headers:{ Origin:origin, 'X-Chia-Menu':'read', 'X-EmDash-Request':'1' }
        })
        assert.equal(denied.status(),403)
      }
      console.log('Paired menu role 40 blocked')
      page.on('dialog', (d) => d.accept())
      const writes = []
      page.on('request', (r) => {
        if (['DELETE', 'PUT'].includes(r.method()) || r.url().endsWith('/unpublish')) writes.push(r.method())
      })
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 844 })
        for (const [k, slug] of [
          ['site_settings', 'global'],
          ['news_categories', 'products'],
          ['product_categories', 'errr'],
          ['homepages', 'home'],
          ['site_pages', 'pages'],
        ]) {
          const url = await path(k, slug)
          await go(page, url)
          const f = page.locator(k === 'homepages' ? '#field-heading_zh' : '#field-title_zh')
          await f.waitFor()
          await page.waitForTimeout(450)
          console.log(width, k, await f.isDisabled(), await page.locator('[data-cl-read-only]').allInnerTexts())
          await snap('role' + width + k, page)
          if (['homepages', 'site_pages'].includes(k)) {
            assert(await f.isEditable())
          } else {
            await page
              .locator('[data-cl-read-only]')
              .getByText(/僅供檢視/)
              .waitFor()
            const rev = (await api(url))._rev
            assert(await f.isDisabled())
            await page.keyboard.press('Control+s')
            const unpublish = page
              .locator('[data-emdash-editor-bar] button')
              .filter({ hasText: '取消發佈' })
              .first()
            assert(await unpublish.isHidden())
            if (width === 390)
              await page.locator('[data-emdash-editor-bar] button[aria-label="Show settings"]').click()
            const panel = page.locator('form [data-sidebar=sidebar][data-side=right][data-state=expanded]').last()
            await panel.waitFor()
            if (width === 390) {
              await panel.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)))
              assert.equal(await panel.getAttribute('aria-hidden'), 'false')
            }
            const trash = panel.locator('[data-testid=content-trash-actions] button').last()
            await trash.waitFor({ state: 'attached' })
            assert(await trash.isHidden())
            assert(await trash.isDisabled())
            await snap('actions' + width + k, page)
            assert.equal((await api(url))._rev, rev)
            console.log('B43', width, k, 'no trash or unpublish')
          }
        }
      }
      assert.deepEqual(writes, [])
    } finally {
      await user.close()
    }
  }
  if (!roles) {
    const k = 'site_settings'
    await view(1088, 768)
    await go(p, await path(k, 'global'))
    const canvas = L('[data-emdash-editor-canvas]'),
      r = await L('[aria-label="調整設定面板大小"]').boundingBox()
    await p.mouse.move(r.x + 2, 440)
    await p.mouse.down()
    await p.mouse.move(r.x - 260, 440, { steps: 12 })
    await p.mouse.up()
    await wait(320)
    for (const w of [1088, 1256, 1255, 390, 320]) {
      await view(w, w < 768 ? 844 : 768)
      await wait(280)
      await canvas.evaluate((e) => (e.scrollTop = 0))
      await wait(80)
      const btn = L('[data-cl-section=footer]')
      const delta = w < 768 ? 194 : 110
      await p.mouse.move(w < 768 ? 176 : 456, 513)
      await p.mouse.wheel(0, delta)
      await p.waitForFunction(
        (d) => document.querySelector('[data-emdash-editor-canvas]').scrollTop >= d - 2,
        delta,
      )
      await wait(400)
      const [x, y, client, top, hit] = await btn.evaluate((e) => {
        const n = e.closest('[data-emdash-editor-canvas]'),
          r = e.getBoundingClientRect(),
          x = r.x + r.width / 2,
          y = r.y + r.height / 2
        return [x, y, n.clientWidth, n.scrollTop, e.contains(document.elementFromPoint(x, y))]
      })
      console.log(w, x, y, client, top, hit)
      assert(hit)
      await snap('wheel-' + w)
      if (w >= 768) await p.mouse.click(x, y)
      else {
        const cd = await c.newCDPSession(p)
        await cd.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
        await cd.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await cd.detach()
      }
      await wait(310)
      assert.equal(await btn.getAttribute('aria-selected'), 'true')
      await tab('basic')
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
