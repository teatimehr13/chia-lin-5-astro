// Inspect the published local admin without touching content or dismissing
// the demo user's first-login preference. Editing tests run on a separate DB.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { localBrowser } from './browser.mjs'
import { collections } from '../cms/site.mjs'
import { siteSections } from '../src/site/admin.mjs'

const folder = 'evidence/cms-ui'
mkdirSync(folder, { recursive: true })
const report = { start: new Date(), collections: {}, screenshots: [], contentWrites: 0, complete: false }
const { browser, page, context } = await localBrowser('http://localhost:4633')
const base = '/_emdash/admin/content/'
const shot = async name => {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(450)
  await page.screenshot({
    path: folder + '/' + name + '.png', animations: 'disabled',
    maskColor: '#e8edf1',
    mask: [page.getByText(/^(?:Dev Admin|dev@emdash\.local)$/)]
  })
  report.screenshots.push(name)
}
const welcome = async () => {
  const box = page.getByRole('dialog')
  if (await box.isVisible()) {
    await page.keyboard.press('Escape')
    await box.waitFor({ state: 'hidden' })
  }
}
try {
  await context.route('**/_emdash/api/auth/me', route => route.request().method() === 'POST'
    ? route.abort() : route.fallback())
  await context.route('**/_emdash/api/content/**', route => {
    if (route.request().method() === 'GET') return route.fallback()
    if (/\/(?:lock|unlock|heartbeat)$/.test(new URL(route.request().url()).pathname)) return route.fallback()
    report.contentWrites++
    return route.abort()
  })
  page.setDefaultTimeout(35000)
  for (const { slug, fields } of collections) {
    const path = base + slug
    const loaded = page.waitForResponse(response => new URL(response.url()).pathname === '/_emdash/api/content/' + slug)
    await page.goto(slug === 'site_settings' ? '/_emdash/api/auth/dev-bypass?redirect=' + path : path)
    await page.waitForURL(u => u.pathname === path)
    const { data: { items } } = await (await loaded).json()
    assert.equal(items.length, slug === 'news' ? 6 : 1)
    const item = items.find(i => slug === 'news' ? i.slug === 'article-2512' : true)
    await page.getByText(item.data.title_zh, { exact: true }).last().waitFor()
    await welcome()
    if (slug === 'news') await shot('news-list')
    await page.goto(path + '/' + item.id + '?locale=zh-TW')
    const ui = page.locator('[data-editorial-field]')
    await ui.first().waitFor()
    await welcome()
    await page.waitForTimeout(700)
    const hidden=slug==='news'?['topics']:slug==='site_settings'?['navigation']:[]
    const names = (await ui.evaluateAll(nodes => nodes.map(e => e.dataset.editorialField))).filter(k=>!hidden.includes(k))
    report.collections[slug] = { count: items.length, fields: names }
    console.log(slug, items.length, names.length)
    await shot(slug)
    if(slug==='homepages'){
      const panel = page.locator('[data-cl-published]')
      const preview = page.frameLocator('[data-cl-published] iframe')
      await panel.locator('summary').click()
      report.published=[]
      for(const [key, language, width] of [['/', 'zh-TW',1440],['/', 'zh-TW',390],['/en/','en',390],['/en/','en',1440]]){
        if(key==='/en/' && width===390)await panel.locator('button[data-path="/en/"]').click()
        await panel.locator('button[data-width="'+width+'"]').click()
        const text = preview.locator('html[lang="'+language+'"] #hero h1')
        await text.waitFor({timeout:15000})
        await text.evaluate(()=>document.fonts.ready)
        const info=await text.evaluate(h=>({width:innerWidth,path:location.pathname,heading:h.textContent.length}))
        assert.ok(info.heading&&info.width===width&&info.path===key, JSON.stringify(info))
        report.published.push(info)
        await shot('preview-'+language+'-'+width)
      }
      await Promise.all([page.waitForResponse(r=>r.request().isNavigationRequest()&&new URL(r.url()).pathname==='/en/'),panel.locator('[data-reload]').click()])
      await panel.locator('summary').click()
      assert.equal(await panel.getAttribute('open'),null)
    }
    const sections = {}
    const tab = key => page.locator('[data-cl-section="' + key + '"]')
    for (const [key, , expected] of siteSections[slug]) {
      await tab(key).click()
      assert.equal(await tab(key).getAttribute('aria-selected'), 'true')
      const shown = await page.locator('[data-editorial-field]:visible').evaluateAll(nodes => nodes.map(e => e.dataset.editorialField))
      assert.deepEqual(shown.toSorted(), expected.filter(k=>!hidden.includes(k)).toSorted())
      sections[key] = shown
      if (key !== 'basic') await shot(slug + '-' + key)
    }
    assert.deepEqual(Object.values(sections).flat().sort(), names.toSorted())
    report.collections[slug].sections = sections
    await page.keyboard.press('End')
    assert.equal(await tab('all').getAttribute('aria-selected'), 'true')
    assert.equal(await page.locator('[data-editorial-field]:visible').count(), names.length)
    await page.keyboard.press('Home')
    assert.equal(await tab('basic').getAttribute('aria-selected'), 'true')
    const missing = fields.filter(f => !names.includes(f.slug)&&!hidden.includes(f.slug)).map(f => f.slug)
    report.collections[slug].missing = missing
    assert.deepEqual(missing, [])
  }
  assert.equal(report.contentWrites, 0)
  report.complete = true
} finally {
  await browser.close()
  report.end = new Date()
  writeFileSync('evidence/cms-ui.json', JSON.stringify(report, null, 2) + '\n')
}
