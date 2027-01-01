// Inspect the published local admin without touching content or dismissing
// the demo user's first-login preference. Editing tests run on a separate DB.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import {startFour} from './four-lab.mjs'
import { localBrowser } from './browser.mjs'
import { collections } from '../cms/site.mjs'
import { siteSections } from '../src/site/admin.mjs'

const folder = 'evidence/cms-ui'
mkdirSync(folder, { recursive: true })
const report = { start: new Date(), collections: {}, screenshots: [], contentWrites: 0, complete: false }
const {origin,server}=await startFour('ui',4738)
const { browser, page, context } = await localBrowser(origin)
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
  const box = page.getByRole('dialog').first()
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
  page.on('pageerror',error=>console.error(error.message.slice(0,180)))
  page.setDefaultTimeout(60000)
  for (const { slug, fields } of collections) {
    const path = base + slug
    console.log('Opening',slug)
    const loaded = page.waitForResponse(response => new URL(response.url()).pathname === '/_emdash/api/content/' + slug)
    await page.goto(slug === 'site_settings' ? '/_emdash/api/auth/dev-bypass?redirect=' + path : path)
    await page.waitForURL(u => u.pathname === path)
    const { data: { items } } = await (await loaded).json()
    assert.equal(items.length, slug === 'news' ? 6 : 1)
    const item = items.find(i => slug === 'news' ? i.slug === 'article-2512' : true)
    await page.locator('main table tbody tr').first().waitFor()
    await welcome()
    if (slug === 'news') await shot('news-list')
    await page.goto(path + '/' + item.id + '?locale=zh-TW')
    const ui = page.locator('[data-editorial-field]')
    await ui.first().waitFor({state:'attached'})
    await page.locator('[data-cl-translation][data-compared=true]').waitFor({state:'attached'})
    await welcome()
    await page.waitForTimeout(700)
    const hidden=slug==='news'?['topics','english_enabled','original_id_zh','original_id_en','original_slug_zh','original_slug_en']:slug==='site_settings'?['navigation','fax']:slug==='homepages'?['title_zh']:['rank']
    const names = (await ui.evaluateAll(nodes => nodes.map(e => e.dataset.editorialField))).filter(k=>!hidden.includes(k))
    report.collections[slug] = { count: items.length, fields: names }
    console.log(slug, items.length, names.length)
    await shot(slug)
    if(slug==='homepages')assert.equal(await page.locator('[data-cl-published]').count(),0)
    const sections = {}
    const tab = key => page.locator('[data-cl-section="' + key + '"]')
    for (const [key, , expected] of siteSections[slug]) {
      if (!key) continue
      await tab(key).click()
      assert.equal(await tab(key).getAttribute('aria-selected'), 'true')
      const bilingual=slug==='homepages'||slug==='site_pages'||slug==='news'
      const shown=new Set()
      for(const lang of bilingual?['zh','en']:['zh']){
        if(bilingual)await page.locator('.cl-language select').selectOption(lang)
        const visible=await page.locator('[data-editorial-field]:visible').evaluateAll(nodes=>nodes.map(e=>e.dataset.editorialField))
        const targets=expected.filter(k=>!hidden.includes(k)&&(!bilingual||!k.endsWith(lang==='zh'?'_en':'_zh')))
        assert.deepEqual(visible.toSorted(),targets.toSorted())
        visible.forEach(k=>shown.add(k))
        if(key!=='basic'||lang==='en')await shot(slug+'-'+key+'-'+lang)
      }
      sections[key]=[...shown]
    }
    assert.deepEqual(Object.values(sections).flat().sort(), names.toSorted())
    report.collections[slug].sections = sections
    assert.equal(await tab('all').count(),0)
    await tab('basic').focus()
    await page.keyboard.press('End')
    assert.equal(await tab(siteSections[slug].filter(([key])=>key).at(-1)[0]).getAttribute('aria-selected'), 'true')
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
  await server.close()
  report.end = new Date()
  writeFileSync('evidence/cms-ui.json', JSON.stringify(report, null, 2) + '\n')
}
