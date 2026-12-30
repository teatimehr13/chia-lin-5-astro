import {migrateFour} from './four-migrate.mjs'
// Rehearse actual editor saves and stale tabs on an isolated clone, never on 4601.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { lab, astro, root } from './runtime.mjs'
import { cloneState } from './load-lab.mjs'
import { session } from './local.mjs'
import { localBrowser, adminPage } from './browser.mjs'
import { importSite } from './site-cms.mjs'

const origin = 'http://localhost:4625'
const project = lab('full')
assert.equal(project.dir, resolve(root, '.local', project.id))
cloneState(project)
const config = resolve(project.dir, 'astro.config.mjs')
const allow = [project.dir, resolve(root, 'node_modules', '@emdash-cms', 'admin', 'dist', 'styles.css')]
writeFileSync(config, readFileSync(config, 'utf8').replace('server: { watch:', 'server: { fs: { allow: ' + JSON.stringify(allow) + ' }, watch:'))
const report = { start: new Date(), run: project.id, complete: false }
const server = await astro(project, 'dev', 4625)
let api, chrome
try {
  api = await session({ origin })
  report.import = await importSite(api)
  await migrateFour(api)
  await api('/auth/me', 'POST', { action: 'dismissWelcome' })
  chrome = await localBrowser(origin)
  const { context, page } = chrome
  await adminPage(page)
  const field = (tab, key) => tab.locator('#field-' + key)
  const section = (tab, key) => tab.locator('[data-cl-section="' + key + '"]')
  const request = (path, method) => r => new URL(r.url()).pathname === '/_emdash/api' + path && r.request().method() === method
  async function open(tab, path) {
    const lock = tab.waitForResponse(request(path + '/lock', 'POST'), { timeout: 35000 })
    await tab.goto('/_emdash/admin' + path + '?locale=zh-TW')
    assert.equal((await lock).status(), 200)
    await section(tab, 'basic').waitFor()
    await tab.waitForTimeout(450)
  }
  const get = async (collection, slug) => {
    const { items } = await api('/content/' + collection + '?limit=50&locale=zh-TW')
    const entry = items.find(row => row.slug === slug)
    return '/content/' + collection + '/' + entry.id
  }
  const save = async (tab, path) => {
    const res = tab.waitForResponse(request(path, 'PUT'))
    await tab.keyboard.press('Control+s')
    return (await res).status()
  }

  const home = await get('homepages', 'home')
  const initial = (await api(home)).item
  const code = 'CmsDraftCheck'
  await open(page, home)
  await field(page, 'heading_zh').fill(code + ' ZH')
  await section(page, 'about').click()
  await field(page, 'about_2_en').fill(code + ' EN')
  await section(page, 'featured').click()
  report.saved = await save(page, home)
  assert.equal(report.saved, 200)
  await page.waitForTimeout(600)
  await open(page, home)
  assert.equal(await field(page, 'heading_zh').inputValue(), code + ' ZH')
  await section(page, 'about').click()
  assert.equal(await field(page, 'about_2_en').inputValue(), code + ' EN')
  const current = await api(home)
  assert.ok(current.item.draftRevisionId && current.item.liveRevisionId === initial.liveRevisionId)
  for (const key of ['slides', 'services', 'regions', 'about_image_left', 'about_image_right']) {
    assert.deepEqual(current.item.data[key], initial.data[key], key)
  }
  const ids = item => item.references.featured.children.map(c => c.id)
  assert.deepEqual(ids(current.item), ids(initial))
  report.savedFields = ['heading_zh', 'about_2_en']
  report.retained = { slides: initial.data.slides.length, services: initial.data.services.length,
    regions: initial.data.regions.length, aboutImages: 2, featured: ids(initial).length }
  await page.goto('/robots.txt')
  await api(home + '/discard-draft', 'POST', { _rev: current._rev })
  assert.equal((await api(home)).item.data.heading_zh, initial.data.heading_zh)

  const news = await get('news', 'article-2512')
  const second = await context.newPage()
  await open(page, news)
  await open(second, news)
  await field(page, 'title_zh').fill(code + ' 1')
  report.winner = await save(page, news)
  assert.equal(report.winner, 200)
  const before = await api(news)
  let puts = 0
  second.on('request', req => {
    if (req.method() === 'PUT' && new URL(req.url()).pathname === '/_emdash/api' + news) puts++
  })
  await field(second, 'title_en').fill(code + ' 2')
  report.stale = await save(second, news)
  assert.equal(report.stale, 409)
  await second.locator('[data-cl-conflict="CONFLICT"]').waitFor()
  await second.keyboard.press('Control+s')
  const dialog = second.waitForEvent('dialog')
  const click = second.locator('[data-cl-action="overwrite"]').click()
  const confirmation = await dialog
  assert.match(confirmation.message(), /整筆內容覆寫/)
  await confirmation.dismiss()
  await click
  await second.waitForTimeout(1600)
  report.stalePuts = puts
  assert.equal(puts, 1)
  assert.equal((await api(news))._rev, before._rev)
  assert.equal(before.item.data.title_zh, code + ' 1')
  assert.equal(await field(second, 'title_en').inputValue(), code + ' 2')
  await second.screenshot({ path: 'evidence/cms-conflict.png', animations: 'disabled', maskColor: '#e8edf1',
    mask: [second.getByText(/^(?:Dev Admin|dev@emdash\.local)$/)] })
  report.canceledOverwritePreservedBoth = true
  await second.close()
  await page.goto('/robots.txt')
  await api(news + '/discard-draft', 'POST', { _rev: before._rev })
  report.verify = await importSite(api, { readOnly: true })
  report.complete = true
} finally {
  if (chrome) await chrome.browser.close()
  if (api) await api('/auth/logout', 'POST', {}).catch(() => {})
  report.flags = server.flags()
  await server.close()
  report.end = new Date()
  writeFileSync('evidence/cms-editor.json', JSON.stringify(report, null, 2) + '\n')
  console.log(report)
}
