import { migrateFour } from './four-migrate.mjs'
// Anonymous SSR and EmDash lifecycle tests on a fresh, private, loopback-only
// copy. Never pass a URL, DB or item ID to this script.
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { parse } from 'parse5'
import { lab, astro } from './runtime.mjs'
import { cloneState } from './load-lab.mjs'
import { session } from './local.mjs'
import { importSite } from './site-cms.mjs'
import fixture from '../fixtures/site/records.json' with { type: 'json' }

const project = lab('full')
cloneState(project)
const origin = 'http://localhost:4625'
const report = { start: new Date(), run: project.id, stages: [], events: [], complete: false }
const server = await astro(project, 'dev', 4625)
const names = ['site_settings', 'homepages', 'site_pages', 'news']
const original = {}, paths = {}
const codes = fixture.records.homepages[0].references.featured
const marker = 'LocalSiteCheck'
let api

async function write(name, action, body = {}) {
  const path = paths[name]
  const { _rev } = await api(path)
  if (action === 'save') await api(path, 'PUT', { _rev, ...body })
  else if (action === 'restore') await api('/revisions/' + original[name].liveRevisionId + '/restore', 'POST', {})
  else await api(path + '/' + action, 'POST', { _rev })
  report.events.push({ name, action, status: api.trace.at(-1).status, end: new Date() })
}

async function draft() {
  const { navigation } = structuredClone(original.site_settings.data)
  const { services, regions, slides, about_image_left } = structuredClone(original.homepages.data)
  const { featured } = original.homepages.references
  const nav = navigation.reverse()
  const settings = { navigation: nav, logo: about_image_left }
  const home = { services, regions, slides: slides.reverse() }
  const pages = {}, article = { topics: [{ key: 'shipping', label_zh: marker + 'Topiczh', label_en: marker + 'Topicen' }] }
  for (const lang of ['zh', 'en']) {
    const key = type => marker + type + lang
    nav[0]['label_' + lang] = key('Nav')
    settings[lang === 'zh' ? 'address' : 'address_en'] = key('Address')
    home['heading_' + lang] = key('Hero')
    services[0]['title_' + lang] = key('Service')
    regions[1]['description_' + lang] = key('Area')
    regions[1]['short_' + lang] = key('Short')
    pages['title_' + lang] = key('Contact')
    pages['privacy_title_' + lang] = key('Privacy')
    article['title_' + lang] = key('Article')
    const body = type => [{ _type: 'block', _key: 'a', style: 'normal', markDefs: [], children: [
      { _type: 'span', _key: 'b', marks: [], text: key(type) + ' <em>literal</em>' }
    ] }]
    pages['privacy_body_' + lang] = body('Policy')
    article['body_' + lang] = body('Body')
  }
  await write('site_settings', 'save', { data: settings })
  await write('homepages', 'save', { data: home, references: { featured: featured.children.map(c => c.id).reverse() } })
  await write('site_pages', 'save', { data: pages })
  await write('news', 'save', { data: article })
  for (const name of names) {
    const { item } = await api(paths[name])
    assert.ok(item.draftRevisionId && item.liveRevisionId === original[name].liveRevisionId, name)
  }
}

function visibleText(html) {
  function text(node) {
    if (['script', 'style', 'template'].includes(node.nodeName)) return ''
    return node.nodeName === '#text' ? node.value : (node.childNodes || []).map(text).join(' ')
  }
  return text(parse(html)).replace(/\s+/g, ' ').trim()
}

async function stage(label, { changed = false, english = true, online = true } = {}) {
  const state = { label, reads: [] }
  report.stages.push(state)
  for (const lang of ['zh', 'en']) {
    const en = lang === 'en'
    const active = online && (!en || english)
    const urls = en ? ['/en/', '/en/latest-news/', '/en/news-sample-1-en/', '/en/contact-us/', '/en/privacy/']
      : ['/', '/news/', '/news-sample-1/', '/contact/', '/privacy-policy/']
    for (const [i, path] of urls.entries()) {
      const start = Date.now()
      const res = await fetch(origin + path, { redirect: 'manual' })
      const raw = await res.text()
      const visible = visibleText(raw)
      const status = i === 2 && !active ? 404 : 200
      state.reads.push({ path, status: res.status, ms: Date.now() - start })
      const message = label + ' ' + path
      assert.equal(res.status, status, message)
      assert.match(res.headers.get('cache-control') ?? '', /no-store/, message)
      if (!changed) assert.ok(!raw.includes(marker), 'draft exposure ' + message)
      const expected = (type, on = true) => assert.equal(visible.includes(marker + type + lang), changed && on, type + ' ' + message)
      expected('Address')
      expected('Nav')
      assert.equal(raw.includes('/mix/common/identity.png" alt='), !changed, 'logo ' + message)
      if (i === 0) {
        expected('Hero')
        expected('Service')
        expected('Article', active)
        assert.equal(raw.includes(marker + 'Short' + lang), changed, 'mobile description ' + message)
        const data = raw.match(/window\.ChiaWP\s*=\s*(\{.*?\});\s*const edition/s)
        assert.ok(data, 'public home payload')
        const { catalog, home } = JSON.parse(data[1])
        assert.deepEqual(catalog.featured, changed ? codes.toReversed() : codes, 'ordered references ' + message)
        assert.equal(home.slides[0].scene, changed ? 'partners' : 'briefing', 'slide order ' + message)
        assert.ok(home.slides.every(slide => [slide.desktop, slide.mobile].every(url => url.startsWith('/_emdash/api/media/file/'))))
        assert.ok(home.about_image_left.url && home.about_image_right.url, 'about photos')
      } else if (i === 1 || i === 2) {
        expected('Article', active)
        // Embedded labels are retired. Even published spoofed labels must never override the linked category.
        expected('Topic', false)
        if (i === 2) expected('Body', active)
        if (i === 2 && active && !changed) assert.ok(visible.includes(original.news.data['title_' + lang]), message)
      } else if (i === 3) expected('Contact')
      else {
        expected('Privacy')
        expected('Policy')
      }
      if (changed && (i === 4 || (i === 2 && active))) {
        // The visitor must see literal angle brackets as text. Meta-description
        // attribute encoding can legitimately differ from the element body.
        const reader = raw.match(/<div class="nr-reader"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? ''
        const literal = '<em>literal</em>'
        report.escaping ??= { checks: 0, plainAttributeOccurrences: 0 }
        report.escaping.checks++
        if (raw.includes(literal)) report.escaping.plainAttributeOccurrences++
        assert.ok(visible.includes(literal) && reader.includes('&lt;em&gt;literal&lt;/em&gt;') &&
          !reader.includes(literal), 'escaped article or policy text ' + message)
      }
    }
  }
  state.complete = true
  console.log(label, state.reads.length)
}

try {
  api = await session({ origin })
  report.import = await importSite(api)
  await migrateFour(api)
  for (const name of names) {
    const path = '/content/' + name
    const { items } = await api(path + '?limit=50&locale=zh-TW')
    const item = items.find(row => row.slug === fixture.records[name][0].slug)
    paths[name] = path + '/' + item.id
    original[name] = (await api(paths[name])).item
  }
  await stage('initial')
  await draft()
  await stage('draft')
  const media = original.homepages.data.slides[0]
  for (const image of [media.mobile, media.desktop, original.homepages.data.about_image_left]) {
    await assert.rejects(api('/media/' + image.id, 'DELETE'), error => error.status === 409 && /IMAGE_IN_USE/.test(error.message))
    report.events.push({ name: 'homepages', action: 'blockImageDeletion', status: 409, end: new Date() })
  }
  for (const name of names) await write(name, 'discard-draft')
  await stage('discard')
  await draft()
  for (const name of names) await write(name, 'publish')
  await stage('publish', { changed: true })
  await write('news', 'save', { data: { english_enabled: false } })
  await stage('englishSwitchDraft', { changed: true })
  await write('news', 'publish')
  await stage('englishDisabled', { changed: true, english: false })
  await write('news', 'unpublish')
  await stage('withdrawn', { changed: true, online: false })
  await write('news', 'publish')
  for (const name of names) await write(name, 'restore')
  await stage('restoreDraft', { changed: true, english: false })
  // The native initial snapshot omits empty columns. Restoring that sparse
  // revision does not necessarily clear a logo chosen later. Emulate the
  // required explicit editor action, then verify the published default image.
  const afterRestore = (await api(paths.site_settings)).item
  report.logoReview = {
    initiallyBlank: !original.site_settings.data.logo,
    explicitRemoval: !!afterRestore.data.logo,
    originalHadNoLogoKey: !Object.hasOwn(original.site_settings.data, 'logo')
  }
  if (!original.site_settings.data.logo && afterRestore.data.logo) {
    await write('site_settings', 'save', { data: { logo: null } })
    assert.ok(!(await api(paths.site_settings)).item.data.logo)
  }
  for (const name of names) await write(name, 'publish')
  await stage('restored')
  report.verify = await importSite(api, { readOnly: true })
  report.complete = true
} finally {
  if (api) await api('/auth/logout', 'POST', {}).catch(() => {})
  report.flags = server.flags()
  await server.close()
  report.end = new Date()
  report.requests = api?.trace.length
  report.reads = report.stages.reduce((sum, step) => sum + step.reads.length, 0)
  writeFileSync('evidence/cms-lifecycle.json', JSON.stringify(report, null, 2) + '\n')
  console.log({ complete: report.complete, reads: report.reads, writes: report.events.length })
}
