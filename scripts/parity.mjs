// Run with node scripts/parity.mjs while the isolated, populated dev server is running.
// Only public localhost GETs. Never follow redirects, execute inline scripts or retain page bodies.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { parse, parseFragment } from 'parse5'

const root = new URL('../', import.meta.url)
const site = 'http://localhost:4633'
const stamp = () => new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' })
const started = stamp()
const read = path => readFileSync(new URL(path, root))
const json = path => JSON.parse(read(path))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const wp = json('.local/wp-ref/public.json')
const wpMeta = json('.local/wp-ref/seo.json')
const products = json('fixtures/full/products.json')
const categories = json('fixtures/full/categories.json')
const paths = json('src/site/paths.json')
const { records, assets } = json('fixtures/site/records.json')
const home = records.homepages[0]
const settings = records.site_settings[0].data
const strings = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const plain = text => (text ?? '').replace(/\r\n?/g, '\n').trim()
const title = row => plain(row.title).replace(/\s+/g, ' ')
const name = c => c.name.replaceAll('&amp;', '&')
const other = lang => lang === 'zh' ? 'en' : 'zh'
const codeOf = (lang, code) => wp.products.find(p => p.lang === lang && p.code === code)
const tid = id => wp.categories.find(c => c.id === id)
const slug = c => paths.categories.find(r => r[c.lang === 'zh' ? 'id' : 'enId'] === c.id)?.slug
const trail = p => {
  const leaf = tid(p.categories[0])
  return [tid(leaf.parent), leaf].filter(Boolean)
}
const catalog = lang => lang === 'zh' ? '/products/' : '/en/products/'
const news = lang => lang === 'zh' ? '/news/' : '/en/latest-news/'
const data = p => products.find(f => f.data.code === p.code).data
const route = (value, base = site) => {
  const url = new URL(value, base)
  if (url.origin !== site || url.username || url.password) return null
  return url.pathname.replace(/%[\da-f]{2}/gi, s => s.toLowerCase()) + url.search
}
const rows = new Map(), files = new Map(), fragments = new Map()
const counters = { anchors: 0, images: 0, externalAnchorsSkipped: 0, retries: 0, productImages: 0 }
const source = { errors: [] }
const check = (item, ok, label) => {
  if (!ok && !item.errors.includes(label)) item.errors.push(label)
}
function add(path, kind, props = {}) {
  const key = route(path)
  if (!key) throw new Error('Invalid local page')
  if (!rows.has(key)) rows.set(key, { path: key, kind, errors: [], ...props })
  return rows.get(key)
}
const counts = { products: 175, categories: 43, posts: 6, pages: 4, postCategories: 1 }
for (const [key, count] of Object.entries(counts)) {
  for (const lang of ['zh', 'en']) check(source, wp[key].filter(x => x.lang === lang).length === count, key + '-' + lang)
}
check(source, products.length === 175 && categories.length === 43 && records.news.length === 6, 'fixture counts')
for (const [key, items] of [['products', wp.products], ['categories', wp.categories], ['stories', wp.posts]]) {
  check(source, paths[key].length * 2 === items.length, key + ' path count')
  for (const item of items) {
    const en = item.lang === 'en'
    const map = paths[key].find(x => x[en ? 'enId' : 'id'] === item.id)
    check(source, map?.[item.lang] === item.encodedPath && map?.[en ? 'id' : 'enId'] === item.translationId,
      key + ' path #' + item.id)
    if (item.code) {
      const fixture = products.find(f => f.slug === map?.slug)
      check(source, fixture?.data.code === item.code && map.code === item.code &&
        plain(map.nhi[item.lang]) === plain(item.meta.nhi_code), 'product map #' + item.id)
      check(source, strings(fixture?.references.categories, trail(item).map(slug)), 'taxonomy #' + item.id)
    }
    if (key === 'categories') {
      const fixture = categories.find(f => f.slug === map?.slug)
      check(source, name(item) === fixture?.data['title_' + item.lang] &&
        strings(fixture.references.parent, item.parent ? [slug(tid(item.parent))] : []), 'category #' + item.id)
    }
  }
}
for (const [kind, items] of [['page', wp.pages], ['story', wp.posts], ['category', wp.categories], ['product', wp.products]]) {
  for (const ref of items) {
    const peer = items.find(x => x.id === ref.translationId)
    const type = kind !== 'page' ? kind : ref.path === news(ref.lang) ? 'news' :
      ref.path.includes('privacy') ? 'privacy' : ref.path.includes('contact') ? 'contact' : 'home'
    const row = add(ref.encodedPath, type, { lang: ref.lang, id: ref.id, ref, canonical: ref.encodedPath, alternate: peer.encodedPath })
    if (ref.code) row.code = ref.code
  }
}
check(source, rows.size === 456, 'WP URL uniqueness')
for (const lang of ['zh','en']) {
  for (const size of [12,24,48]) {
    for (let page = 1; page <= Math.ceil(175 / size); page++) {
      const suffix = page === 1 ? '' : '?catalog_page=' + page + (size === 12 ? '' : '&size=' + size)
      add(catalog(lang) + (page === 1 && size !== 12 ? '?size=' + size : suffix), 'catalog', {
        lang, page, size, canonical: catalog(lang) + suffix, alternate: catalog(other(lang)) + suffix
      })
    }
  }
  add(news(lang) + '?news_page=2', 'news', { lang, page: 2, canonical: news(lang)+'?news_page=2', alternate: news(other(lang))+'?news_page=2' })
}
for (const ref of wp.postCategories) add(ref.encodedPath, 'newsArchive', {
  lang: ref.lang, id: ref.id, canonical: news(ref.lang), alternate: news(other(ref.lang))
})

const attr = (n, key) => n?.attrs?.find(a => a.name === key)?.value
const text = n => n?.value ?? (n?.childNodes ?? []).map(text).join('')
const match = (n, sel) => sel[0] === '#' ? attr(n, 'id') === sel.slice(1) : sel[0] === '.' ?
  attr(n, 'class')?.split(/\s+/).includes(sel.slice(1)) : sel === '*' || n.tagName === sel
function all(parent, selector) {
  const nodes = []
  function visit(n) {
    if (n.tagName && match(n, selector)) nodes.push(n)
    n.childNodes?.forEach(visit)
  }
  if (parent) visit(parent)
  return nodes
}
const one = (parent, sel) => all(parent, sel)[0]
const val = (n, sel) => plain(text(one(n, sel)))
const href = n => attr(n, 'href')
const src = n => attr(n, 'data-original') || attr(n, 'src')
const blocks = node => all(node, '*').filter(e => /^(p|li|h[2-6]|blockquote)$/.test(e.tagName))
  .map(e => [e.tagName, plain(text(e))])

function asset(row, value, type = 'image', digest) {
  const key = value && route(value, site + row.path)
  if (!key) return check(row, false, 'missing or remote ' + type)
  if (!files.has(key)) files.set(key, { path: key, type, errors: [], expected: new Set(), origins: new Set() })
  const file = files.get(key)
  file.origins.add(row)
  if (digest) file.expected.add(digest)
}
const digests = new Map()
function photo(row, value, p, i = 0) {
  const img = wp.images.find(x => x.id === p.images[i])
  if (!img) return check(row, false, 'unknown attachment')
  const filename = p.code + '-' + (i + 1) + '.' + img.file.split('.').pop()
  check(row, data(p).gallery[i]?.photo === filename && (i || data(p).photo === filename), 'image order')
  if (!digests.has(filename)) digests.set(filename, hash(read('fixtures/full/images/' + filename)))
  asset(row, value, 'image', digests.get(filename))
}

function inspectProduct(row, main, doc) {
  const { ref: p, lang } = row
  const d = data(p)
  check(row, attr(main, 'data-code') === p.code && plain(p.meta.product_id) === p.code, 'product_id')
  check(row, val(main, 'h1') === title(p) && title(p) === d['title_' + lang], 'title')
  check(row, val(one(main, '.product-summary'), 'p') === plain(p.content) && plain(p.content) === d['description_' + lang], 'description')
  check(row, val(main, '.product-category') === trail(p).map(name).join('　/　'), 'parent / category')
  const fields = [
    ['specification','產品規格','Specification'],['nhi_code','健保碼','NHI code'],
    ['ingredient','主成分','Active ingredients'],['indication','適應症','Indications'],
    ['dosage','用法用量','Dosage and administration'],['notes','備註','Notes']
  ]
  const actual = all(main,'dt').map(dt => [plain(text(dt)), val(dt.parentNode,'dd')])
  const expected = []
  if (wp.products.some(x => x.lang === lang && x.id !== p.id && title(x) === title(p))) {
    expected.push([lang === 'zh' ? '品號' : 'Item no.', p.code])
  }
  for (const [key, zh, en] of fields) {
    const raw = plain(p.meta[key]), label = lang === 'zh' ? zh : en
    if (raw) expected.push([label, raw])
    check(row, (actual.find(pair => pair[0] === label)?.[1] ?? '') === raw, key)
    if (key !== 'nhi_code') check(row, raw === plain(d[key + '_' + lang]), 'fixture ' + key)
  }
  check(row, strings(actual, expected), 'definition list')
  const lead = one(one(main,'.product-photo'),'img')
  check(row, attr(lead,'alt') === d['alt_' + lang], 'image alt')
  const thumbs = all(one(main,'.album-thumbs'),'img').map(src)
  check(row, thumbs.length === (p.images.length > 1 ? p.images.length : 0) &&
    (!thumbs.length || thumbs[0] === src(lead)) && p.images.length === d.gallery.length, 'gallery')
  p.images.forEach((id, i) => photo(row, i ? thumbs[i] : src(lead), p, i))
  row.photos = p.images.length
  counters.productImages += p.images.length
  const description = all(doc,'meta').find(m => attr(m,'name') === 'description')
  check(row, plain(attr(description,'content')) === plain(wpMeta[lang+'-'+p.code].description), 'seo description')
  for (const card of all(one(main,'.related'),'article')) {
    const related = codeOf(lang, attr(card,'data-code'))
    check(row, related && related.code !== p.code && trail(related)[0].id === trail(p)[0].id &&
      route(href(one(card,'a'))) === route(related.encodedPath) && cardTitle(card) === title(related), 'related product')
    if (related) photo(row, src(one(card,'img')), related)
  }
}

const cardTitle = card => [val(card,'.maker'), val(card,'strong')].filter(Boolean).join(' ')
function inspectList(row, main) {
  const { ref, lang, page = 1, size = 12 } = row
  const entries = wp.products.filter(p => p.lang === lang && (!ref || trail(p).some(c => c.id === ref.id)))
  row.total = entries.length
  check(row, Number(val(main,'#count').match(/\d+/)?.[0]) === entries.length, 'count')
  if (ref) check(row, val(main,'#group-title') === name(ref), 'category title')
  const cards = all(one(main,'#results'),'article')
  const wanted = entries.slice((page-1)*size, page*size)
  check(row, strings(cards.map(n => attr(n,'data-code')), wanted.map(p => p.code)), 'page sequence')
  cards.forEach((card,i) => {
    const p = wanted[i]
    if (!p) return
    check(row, route(href(one(card,'a'))) === route(p.encodedPath) && cardTitle(card) === title(p) &&
      val(card,'.spec').replace(/^(?:規格|Package)(?:\s+|$)/,'') === plain(p.meta.specification) &&
      val(card,'.category') === name(trail(p).at(-1)), 'card ' + p.code)
    photo(row, src(one(card,'img')), p)
  })
  const links = all(one(main,'#categories'),'a')
  check(row, strings(links.map(href).map(u => route(u)).sort(), wp.categories.filter(c => c.lang === lang)
    .map(c => route(c.encodedPath)).sort()), 'category links')
}

function inspectHome(row, main) {
  const { lang } = row
  const d = home.data
  const compact = s => s.replace(/\s+/g, '')
  check(row, compact(val(main,'h1')) === compact(d['heading_' + lang]), 'home heading')
  for (const key of ['summary','about_1','about_2','about_button_text']) {
    check(row, compact(text(one(main,key === 'summary' ? '#hero' : '#about'))).includes(compact(d[key + '_' + lang])), key)
  }
  const slides = all(one(main,'#hero'),'picture')
  check(row, slides.length === 5, 'hero slide count')
  d.slides.forEach((s,i) => {
    asset(row, src(one(slides[i],'img')), 'image', assets[s.desktop].sha256)
    asset(row, attr(one(slides[i],'source'),'data-original'), 'image', assets[s.mobile].sha256)
  })
  for (const file of [d.about_image_left,d.about_image_right]) {
    asset(row, src(all(main,'img').find(img => attr(img,'data-file') === file)), 'image', assets[file].sha256)
  }
  const featured = home.references.featured.map(c => codeOf(lang,c))
  const links = all(one(main,'#products'),'h3').map(h => route(href(one(h,'a'))))
  check(row, strings(links, featured.map(p => route(p.encodedPath))), 'featured order')
  const pics = all(one(main,'#products'),'img')
  featured.forEach((p, i) => photo(row, src(pics[i]), p))
}

function inspectPage(row, doc) {
  const { lang, kind, ref, canonical, alternate } = row
  const en = lang === 'en'
  const mains = all(doc,'main').filter(m => attr(m,'hidden') === undefined)
  const main = mains[0]
  const head = one(doc,'head')
  check(row, mains.length === 1 && !!val(main,'h1') && all(doc,'h1').length === 1, 'active main and h1')
  check(row, attr(one(doc,'html'),'lang') === (en ? 'en' : 'zh-TW'), 'lang')
  const links = all(head,'link')
  const primary = links.filter(n => attr(n,'rel') === 'canonical')
  const byLang = links.filter(n => attr(n,'rel') === 'alternate')
  const zh = en ? alternate : canonical
  const matchesUrl = (link, target) => href(link)?.startsWith(site + '/') && route(href(link)) === route(target)
  check(row, primary.length === 1 && matchesUrl(primary[0], canonical), 'canonical')
  check(row, byLang.length === 3, 'alternate count')
  for (const [locale, target] of [['zh-TW',zh],['en',en ? canonical : alternate],['x-default',zh]]) {
    check(row, matchesUrl(byLang.find(n => attr(n,'hreflang') === locale),target), 'hreflang ' + locale)
  }
  check(row, route(href(one(doc,'.lang'))) === route(alternate), 'language switch')
  check(row, all(head,'meta').some(n => attr(n,'name') === 'robots' && attr(n,'content')?.split(',').includes('noindex')), 'noindex')
  const prefix = kind === 'home' ? '' : kind === 'catalog' ? (en ? 'Products' : '藥品') :
    kind.startsWith('category') ? name(ref) : kind === 'news' || kind === 'newsArchive' ? (en ? 'News' : '最新消息')+(row.page===2?' · 2':'') : title(ref)
  const company = settings.title_zh
  check(row, val(head,'title') === (prefix ? prefix + ' – ' : '') + company, 'SSR title')
  if (kind === 'product') inspectProduct(row, main, doc)
  if (kind === 'catalog' || kind.startsWith('category')) inspectList(row, main)
  if (kind === 'home') inspectHome(row, main)
  if (kind === 'privacy' || kind === 'story') {
    check(row, val(main,'h1') === ref.title, 'title')
    check(row, strings(blocks(one(main,'.nr-reader')), blocks(parseFragment(ref.content))), 'body blocks')
    if (kind === 'story') check(row, attr(one(main,'time'),'datetime') === ref.date.slice(0,10), 'story date')
  }
  if (kind === 'contact') {
    check(row, val(main,'h1').endsWith(ref.title), 'contact heading')
    for (const [key,value] of Object.entries(wp.contact)) {
      check(row, val(main,'.iq-directory').includes(en && key === 'address' ? settings.address_en : value), 'contact ' + key)
    }
  }
  if (kind === 'news' || kind === 'newsArchive') {
    const start = ((row.page ?? 1)-1)*5
    const entries = wp.posts.filter(x => x.lang === lang).slice(start,start+5)
    const cards = all(main,'.nr-story')
    check(row, strings(cards.map(a => [Number(attr(a,'data-item')),val(a,'h2'),attr(one(a,'time'),'datetime'),
      route(href(a), site + row.path)?.split('?')[0]]),
      entries.map(p => [p.id,p.title,p.date.slice(0,10),route(p.encodedPath)])), 'news cards')
  }
}

function discover(row, doc) {
  row.targets = new Set()
  row.ids = new Set()
  for (const n of all(doc,'*')) {
    if (attr(n,'id')) row.ids.add(attr(n,'id'))
    if (n.tagName === 'a') {
      const value = href(n)
      if (!value) continue
      const url = new URL(value, site + row.path)
      const path = route(url)
      if (!path) { counters.externalAnchorsSkipped++; continue }
      counters.anchors++
      row.targets.add(path)
      if (url.hash) {
        const key = path + url.hash
        if (!fragments.has(key)) fragments.set(key, { path, id: decodeURIComponent(url.hash.slice(1)), origins: new Set() })
        fragments.get(key).origins.add(row)
      }
      if (!rows.has(path)) {
        const base = rows.get(route(url.pathname))
        const page = Number(url.searchParams.get('catalog_page'))
        if (page && base?.kind === 'category') {
          const q = page > 1 ? '?catalog_page=' + page : ''
          add(path, 'categoryPage', { lang: base.lang, ref: base.ref, page, size: 12,
            canonical: base.canonical + q, alternate: base.alternate + q })
        } else add(path,'linked')
      }
    }
    if (['img','image'].includes(n.tagName)) { counters.images++; asset(row, src(n) || href(n)) }
    if (attr(n,'srcset')) {
      for (const part of attr(n,'srcset').split(',')) { counters.images++; asset(row, part.trim().split(/\s+/)[0]) }
    }
    if (n.tagName === 'meta' && attr(n,'property') === 'og:image') asset(row, attr(n,'content'))
    if (n.tagName === 'link' && attr(n,'rel') === 'icon') asset(row, href(n))
    if (n.tagName === 'link' && attr(n,'rel') === 'stylesheet') asset(row, href(n), 'css')
    if (n.tagName === 'script' && src(n)?.startsWith('/mix/')) asset(row, src(n), 'js')
  }
}

async function get(item) {
  const url = new URL(item.path, site)
  if (!route(url) || /^\/(?:api\/|_emdash\/(?!api\/media\/file\/)|@|\.)/.test(url.pathname)) {
    item.errors.push('outside public GET scope')
    return
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) { counters.retries++; await delay(attempt * 1000) }
    try {
      const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(22000) })
      item.status = res.status
      const bytes = Buffer.from(await res.arrayBuffer())
      if (res.status >= 500 && attempt < 2) continue
      if (res.status !== 200) { item.errors.push('HTTP ' + res.status); return }
      const mime = res.headers.get('content-type') || ''
      const expected = { image: /^image\//, css: /text\/css/, js: /javascript/ }[item.type] ?? /text\/html/
      check(item, expected.test(mime) && bytes.length > 0, 'response type or size')
      return bytes
    } catch (e) {
      if (attempt === 2) item.errors.push(e.name)
    }
  }
}

async function pool(map, fn) {
  const queue = map.values()
  let done = 0
  async function worker() {
    for (const item of queue) {
      const bytes = await get(item)
      if (bytes) fn(item, bytes)
      if (item.errors.length) console.log(item.kind ?? item.type, item.code ?? item.id ?? item.path.slice(0,52), item.errors)
      if (++done % 50 === 0) console.log(stamp(), done, '/', map.size)
    }
  }
  await Promise.all([worker(), worker()])
}
console.log(started, 'source', source.errors.length, source.errors.slice(0,8), 'pages', rows.size)
await pool(rows, (row, bytes) => {
  const doc = parse(bytes.toString())
  if (row.kind !== 'linked') inspectPage(row, doc)
  discover(row, doc)
})
for (const row of rows.values()) {
  for (const path of row.targets ?? []) check(row, rows.get(path)?.status === 200, 'broken link')
}
for (const { path, id, origins } of fragments.values()) {
  for (const row of origins) check(row, rows.get(path)?.ids?.has(id), 'anchor #' + id)
}
await pool(files, (file, bytes) => {
  if (file.expected.size) check(file, file.expected.size === 1 && file.expected.has(hash(bytes)), 'image content')
  if (file.type === 'css') {
    for (const [,url] of bytes.toString().replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/url\(\s*["']?([^"')\s]+)/gi)) {
      if (url.startsWith('#') || url.startsWith('data:') || !/\.(?:jpe?g|png|webp|svg|gif|avif)(?:[?#]|$)/i.test(url)) continue
      const value = new URL(url, site + file.path).href
      for (const origin of file.origins) asset(origin, value)
    }
  }
})
for (const file of files.values()) {
  if (file.errors.length) for (const row of file.origins) check(row, false, file.type + ' HTTP or content')
}
const pages = Array.from(rows.values(), ({ ref, ids, targets, ...row }) => row)
const resources = Array.from(files.values(), ({ path, type, errors, status, expected }) => ({
  path, type, errors, status, digestChecked: !!expected.size
}))
const failed = pages.filter(row => row.errors.length)
const broken = resources.filter(file => file.errors.length)
const ok = !source.errors.length && !failed.length && !broken.length
const summary = { started, ended: stamp(), zone: 'Asia/Taipei', site, ok, source, ...counters,
  uniqueProductFiles: digests.size, pageCount: pages.length, fragments: fragments.size, assets: files.size,
  failedPages: failed.length, failedAssets: broken.length,
  byKind: Object.fromEntries(Object.entries(Object.groupBy(pages, p => p.kind)).map(([k,v]) => [k,v.length])) }
console.log(summary)
writeFileSync(new URL('evidence/parity.json',root), JSON.stringify({ summary, pages, resources }, null, 2) + '\n')
const md = [
  '# 嘉林雙語前台逐頁核對', '',
  started + ' 至 ' + summary.ended + '（台北時間），' + (ok ? '本次通過。' : '有差異待查。'), '',
  '以 node scripts/parity.mjs 對 ' + site + ' 進行本機公開 GET，同時至多兩個請求。詳細結果見 parity.json。', '',
  '| 檢查類別 | 頁數 | 有差異 |','|---|---:|---:|',
  ...Object.entries(summary.byKind).map(([key,n]) => '| ' + key + ' | ' + n + ' | ' + failed.filter(r => r.kind === key).length + ' |'),
  '', '共 ' + pages.length + ' 頁。來源對照差異 ' + source.errors.length + ' 項，頁面差異 ' + failed.length +
    ' 頁，圖片與樣式、腳本等 ' + resources.length + ' 個網址中有 ' + broken.length + ' 個異常。', '',
  '- 依本機 WP 公開快照、fixtures/full、fixtures/site 及 src/site/paths.json 對照雙語原網址、原編號與翻譯配對。',
  '- 商品檢查品名、品號、說明、規格、健保碼、主成分、適應症、用法用量、備註、父子分類、圖片順序、主圖替代文字及 SEO。空值也檢查。品名收合空白，分類解碼 HTML 實體，其餘欄位只處理換行格式及前後空白。含 89、169 在內均直接比對 WP 各語原文。',
  '- 商品圖片累計 ' + counters.productImages + ' 筆語言與圖檔關聯，共 ' + digests.size + ' 個來源檔。以 SHA-256 比對主圖、相簿、列表圖及首頁指定圖檔。',
  '- 商品總表雙語各以每頁 12、24、48 件走完分頁，比對實際順序、品名、規格、分類、網址及圖片。消息與隱私權依段落和標題比對，聯絡頁檢查聯絡資訊，首頁檢查標題、簡介、主視覺及精選品項。',
  '- 指定頁檢查 SSR 標題、語言、canonical、hreflang、切換語言、noindex。另循 HTML 內連結檢查 HTTP，含查詢網址與錨點。額外 linked 網址只核對 HTTP、連結與資源。',
  '- 無登入或表單提交。未測站外網址、瀏覽器執行後的狀態、版面、後台、正式環境或醫藥內容正確性。', '',
  ...source.errors, ...failed.slice(0,20).map(row => '- ' + row.kind + ' ' + (row.id ?? row.path) + ' ' + row.errors.join('、')), ''
]
writeFileSync(new URL('evidence/parity.md',root), md.join('\n'))
if (!ok) process.exitCode = 1
