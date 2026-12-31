// Offline SSR tests. No CMS, browser, or server is required.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'
import { experimental_AstroContainer } from 'astro/container'
import { transform } from '@astrojs/compiler-rs'
import { parseFragment } from 'parse5'
import { homeContent, newsItems, settings } from '../src/site/content.ts'
import { photoAttrs, roles } from '../src/images/pictures.ts'
import { photoGuard } from '../src/images/guard.ts'
import fixture from '../fixtures/site/records.json' with { type: 'json' }
import products from '../fixtures/full/products.json' with { type: 'json' }
import paths from '../fixtures/paths.json' with { type: 'json' }

const file = new URL('../src/site/Home.astro', import.meta.url)
// Node cannot load .astro imports from a data URL. Compile nested components too.
function moduleURL(file) {
  const source = transform(readFileSync(file, 'utf8'), {
    filename: file.pathname, internalURL: import.meta.resolve('astro/runtime/server/index.js'), resolvePath: spec => spec,
  })
  assert.deepEqual(source.diagnostics, [])
  const compiled = source.code.replace(/from "(\.\.?\/[^"]+)"/g, (_, spec) => {
    const url = new URL(spec, file)
    return 'from "' + (spec.endsWith('.astro') ? moduleURL(url) : url.href) + '"'
  })
  return 'data:text/javascript;charset=utf-8,' + encodeURIComponent(compiled)
}
const {default: Home} = await import(moduleURL(file))
const container = await experimental_AstroContainer.create()
const render = props => container.renderToString(Home, {props})
const {records} = fixture
const setup = lang => {
  const { info } = settings(records.site_settings[0].data, lang)
  const {data, references: {featured}} = records.homepages[0]
  const home = homeContent({...data, status: 'published'}, lang, info.address, featured)
  const urls = lang === 'en'
    ? {catalog:'/en/products/', inquiry:'/en/contact-us/', news:'/en/latest-news/'}
    : {catalog:'/products/', inquiry:'/contact/', news:'/news/'}
  const news = newsItems(records.news.map(({data}) => ({...data, status:'published'})), lang)
  const items = products.map(({slug, data}) => ({
    title: data['title_' + lang], code: data.code, photo: '/images/' + data.photo,
    url: paths.products.find(row => row.slug === slug)[lang], fields: {ingredient: data['ingredient_' + lang]}
  }))
  return {lang, home, info, urls, news, catalog: {items, featured}}
}
function collect(node, predicate) {
  return [...(predicate(node) ? [node] : []), ...(node.childNodes || []).flatMap(c => collect(c, predicate))]
}
const attr = (node, key) => node.attrs?.find(a => a.name === key)?.value
const byClass = (root, name) => collect(root, node => attr(node, 'class')?.split(' ').includes(name))
const text = node => collect(node, i => i.nodeName === '#text').map(i => i.value).join('').replace(/\s+/g,' ').trim()
const tag = (root, name) => collect(root, node => node.tagName === name)

for (const lang of ['zh','en']) test(lang + ' • seven sections, full server text, featured order and original URLs', async () => {
  const props = setup(lang)
  const root = parseFragment(await render(props))
  const main = tag(root, 'main')[0]
  assert.deepEqual(tag(main, 'section').map(s => attr(s, 'id')), ['hero','about','service','products','area','news','contact'])
  assert.deepEqual(tag(root, 'template').map(t => attr(t, 'id')), ['office-counties','paper-map'])
  assert.equal(tag(main, 'picture').length, 5)
  assert.equal(byClass(main, 'sv-drawing').length, 8)
  assert.equal(byClass(main, 'sv-entry').length, 4)
  assert.equal(collect(main, n => attr(n,'data-city') !== undefined).length, 6)
  assert.equal(byClass(main, 'pd-pack').length, 8)
  assert.equal(byClass(main, 'nw-item').length, 5)
  const copy = text(main)
  for (const field of ['heading','summary','about_1','about_2']) {
    assert.ok(copy.includes(props.home[field].replaceAll('\n', lang === 'en' ? ' ' : '')), field)
  }
  for (const {title, summary} of props.home.services) {
    assert.ok(copy.includes(title))
    assert.ok(copy.includes(summary))
  }
  const selected = props.catalog.featured.map(code => props.catalog.items.find(item => item.code === code))
  assert.deepEqual(byClass(main, 'pd-slot').map(slot => attr(tag(slot,'a')[0],'href')), selected.map(p => p.url))
  assert.deepEqual(byClass(main, 'pd-slot').map(text), selected.map(p => p.title))
  assert.deepEqual(byClass(main, 'nw-item').map(a => attr(a, 'href')), props.news.slice(0,5).map(p => p.url))
  if (lang === 'en') {
    assert.doesNotMatch(copy, /\p{Script=Han}/u)
    for (const name of ['company-stats','ct-description','pd-ingredient','pd-summary']) assert.equal(byClass(main,name).length,0)
    assert.doesNotMatch(copy,/Products in stock|Years of experience|two business days|Distribution certified|\d+\+/)
    assert.ok(copy.includes('We supply medicines to hospitals, clinics and pharmacies.'))
  }
})
test('CMS field changes are escaped, references stay unambiguous, missing product slots disappear', async () => {
  const props = setup('zh')
  const value = 'A & B <em>raw</em> "sample"'
  props.home.about_1 = value
  props.home.unchanged.about_1 = false
  props.home.services[0].summary = value
  props.home.services[0].art = 'lab'
  props.home.slides = [{scene:'park', desktop:'/images/portrait.webp'}]
  props.news[0].title = value
  const {items, featured} = props.catalog
  items.push(items.find(p => p.code === featured[0]))
  props.catalog.featured = [featured[0], 'not-published', featured[1], featured[1]]
  const root = parseFragment(await render(props))
  assert.equal(tag(root, 'em').length, 0)
  assert.equal(text(root).split(value).length, 4)
  assert.equal(byClass(root, 'pd-pack').length, 1)
  assert.equal(byClass(root, 'pd-turn').length, 0)
  assert.equal(attr(byClass(root, 'sv-scene')[0], 'data-model'), 'oem')
  assert.equal(attr(tag(root, 'source')[0], 'srcset'), '/images/portrait.webp')
  props.catalog.featured = []
  props.news = []
  const empty = parseFragment(await render(props))
  assert.equal(byClass(empty, 'pd-pack').length, 0)
  assert.equal(byClass(empty, 'nw-item').length, 0)
  assert.equal(attr(byClass(empty, 'primary')[0], 'href'), props.urls.catalog)
})
test('all production homepage scripts can be parsed as a single deferred script chain', () => {
  const files = 'pictures catalog-data icons layouts briefing site scenery about services products area footer motion/entrance'.split(' ')
  const js = files.map(name => readFileSync(new URL('../public/mix/' + name + '.js', import.meta.url), 'utf8'))
  new Script(js.join('\n;\n'))
})
test('new media uses the same approved responsive sizes in the browser and SSR', () => {
  const window = {}
  new Script(readFileSync(new URL('../public/mix/pictures.js',import.meta.url),'utf8')).runInNewContext({window,URLSearchParams})
  for (const key of ['imported.jpg','native.revision.png']) for (const role of Object.keys(roles)) {
    const url = '/_emdash/api/media/file/' + key
    const html = photoAttrs(url,role)
    assert.deepEqual({...window.ChiaPhotos.attrs(url,role)},html)
    assert.ok(html.src.startsWith('/_image?') && html.srcset && html.sizes)
    for(const item of html.srcset.split(', ')) {
      const href = new URL(item.split(' ')[0],'http://localhost:4601')
      assert.equal(photoGuard(href),undefined)
      href.searchParams.append('w','5000')
      assert.equal(photoGuard(href)?.status,400)
    }
  }
  const url = '/_emdash/api/media/file/small.webp'
  const small = photoAttrs(url,'detail',true,349)
  assert.equal(small.srcset,small.src + ' 1x')
  assert.equal(small.src,photoAttrs(url,'zoom',true,349).src)
})
