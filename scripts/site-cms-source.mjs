// One-time local extraction. Only anonymous GETs to the two public mix pages.
// The importer uses the resulting fixtures and never needs WordPress or its backup.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { parseFragment } from 'parse5'

const file = name => new URL('../' + name, import.meta.url)
const read = name => readFileSync(file(name), 'utf8')
const wp = JSON.parse(read('.local/wp-ref/public.json'))
const source = '../.studio-backups/chia-pilot-run/site/wp-content/'
const theme = source + 'themes/chia-lin/'
const origin = 'http://127.0.0.1:53570'
async function get(path) {
  const response = await fetch(origin + path, { redirect: 'error' })
  assert.equal(response.status, 200)
  const text = await response.text()
  const match = text.match(/window\.ChiaWP\s*=\s*(\{.*?\})\s*;/s)
  assert.ok(match)
  const { home, news, catalog } = JSON.parse(match[1])
  return { home, news, featured: catalog?.featured }
}

// This backup only uses ordinary paragraphs, section headings and one-level lists.
// Refuse unfamiliar markup so a re-import cannot silently discard new content.
function portable(text) {
  const result = []
  let n = 0
  const key = () => 'wp' + (++n).toString(36)
  function visit(node) {
    const tag = node.nodeName
    if (tag === '#comment' || (tag === '#text' && !node.value.trim())) return
    if (['#document-fragment', 'div', 'ul'].includes(tag)) return node.childNodes.forEach(visit)
    assert.ok(['h2', 'p', 'li'].includes(tag), tag)
    const block = { _type: 'block', _key: key(), style: tag === 'h2' ? tag : 'normal', markDefs: [], children: [] }
    if (tag === 'li') Object.assign(block, { listItem: 'bullet', level: 1 })
    for (const child of node.childNodes) {
      const marks = []
      if (child.nodeName === 'strong') marks.push('strong')
      else if (child.nodeName === 'a') {
        const href = child.attrs.find(a => a.name === 'href')?.value
        assert.match(href, /^mailto:[\w.+-]+@[\w.-]+$/)
        const id = key()
        block.markDefs.push({ _type: 'link', _key: id, href })
        marks.push(id)
      } else assert.equal(child.nodeName, '#text')
      if (marks.length) assert.equal(child.childNodes.length, 1)
      const span = marks.length ? child.childNodes[0] : child
      assert.equal(span.nodeName, '#text')
      block.children.push({ _type: 'span', _key: key(), text: span.value, marks })
    }
    assert.ok(block.children.length)
    result.push(block)
  }
  visit(parseFragment(text))
  assert.ok(result.length)
  return result
}

const { home, featured } = await get('/')
const { news } = await get('/news/')
const page = path => wp.pages.find(p => p.path === path)
const blocks = [...page('/en/').content.matchAll(/<!-- wp:chln\/([\w-]+) (\{.*?\})\s*\/?-->/gs)]
  .map(([, type, json]) => ({ type, ...JSON.parse(json) }))
const block = type => blocks.find(b => b.type === type)
const lines = text => text.replace(/<br\s*\/?>/gi, '\n')
const [enFirst, enSecond] = lines(block('about').summary).split('\n')
const enServices = blocks.filter(b => b.type === 'service-item')
const strings = new Map([...read(theme + 'languages/en_US.po').matchAll(/msgid "(.+)"\r?\nmsgstr "(.+)"/g)].map(m => [m[1], m[2]]))
const nav = wp.menus.find(menu => menu.lang === 'en' && menu.location === 'primary').items
const zh = read(theme + 'inc/mix-navigation.php').match(/\$defaults = array\((.*?)\);/s)[1]
const areas = read(theme + 'template-parts/mix/home.php').match(/服務據點 <small>([^<]+)<\/small>/)[1]
const navigation = [...zh.matchAll(/'(\w+)' => '([^']+)'/g)].map(([, section, label_zh]) => {
  const path = { news: '/en/latest-news/', contact: '/en/contact-us/', products: '/en/products/' }[section]
  const label_en = section === 'area' ? areas : nav.find(i => i.path === (path || '/en/#' + section)).title
  return { section, label_zh, label_en }
})
assert.equal(navigation.length, 6)
const dump = gunzipSync(readFileSync(file('../' + wp.source.sql))).toString('utf8')
const addresses = [...dump.matchAll(/新北市三重區新北大道二段139巷29號\\";i:1;s:82:\\"(No\. 29, Ln\. 139[ a-zA-Z0-9,.]+)\\"/g)]
assert.equal(addresses.length, 1)
const address_en = addresses[0][1]
assert.equal(address_en.length, 82)
assert.equal(wp.contact.address, '新北市三重區新北大道二段139巷29號')
const assets = {}
for (const [name, image] of Object.entries(home.media)) {
  assert.match(name, /^[\w-]+\.(webp|jpg)$/)
  assert.equal(image.url, origin + '/wp-content/uploads/2026/05/' + name)
  const data = readFileSync(file('public/mix/' + name))
  assert.ok(data.equals(readFileSync(file(source + 'uploads/2026/05/' + name))), name)
  assets[name] = { alt: image.alt, sha256: createHash('sha256').update(data).digest('hex') }
}
assert.equal(Object.keys(assets).length, 12)
assert.equal(home.slides.length, 5)
assert.equal(home.services.length, 4)
assert.equal(enServices.length, 4)
assert.equal(home.regions.length, 3)
assert.ok(!home.about_image_left.url && !home.about_image_right.url)
assert.deepEqual(home.featured.map(id => wp.products.find(p => p.id === id && p.lang === 'zh')?.code), featured)
assert.equal(featured.length, 8)
const site_settings = [{ slug: 'global', data: { title_zh: '嘉林藥品', ...wp.contact, address_en, navigation } }]
const homepages = [{ slug: 'home', data: {
  title_zh: page('/').title, heading_zh: home.heading, heading_en: lines(block('hero').heading),
  summary_zh: home.summary, summary_en: block('hero').summary,
  slides: home.slides.map(({ scene, desktop, mobile }) => {
    assert.ok(!desktop && !mobile)
    return { scene, desktop: scene + '.webp', mobile: scene + '-mobile.webp' }
  }),
  about_1_zh: home.about_1, about_1_en: enFirst, about_2_zh: home.about_2, about_2_en: enSecond,
  about_image_left: 'picking.webp', about_image_right: 'dispatch.jpg',
  about_button_text_zh: home.about_button_text, about_button_text_en: areas,
  services: home.services.map(({ art, title, summary, eyebrow }, i) => ({
    art, title_zh: title, title_en: enServices[i].title,
    eyebrow_zh: eyebrow, eyebrow_en: enServices[i].eyebrow, summary_zh: summary, summary_en: enServices[i].summary
  })),
  regions: home.regions.map(({ region, city, name, description, short }, i) => {
    const english = strings.get(i ? city : name)
    assert.ok(english)
    return { region, city_zh: city, city_en: english, name_zh: name, name_en: english,
      ...(i ? { description_zh: description, short_zh: short } : {}) }
  })
}, references: { featured } }]
const site_pages = [{ slug: 'pages', data: {
  title_zh: page('/contact/').title, title_en: page('/en/contact-us/').title,
  privacy_title_zh: page('/privacy-policy/').title, privacy_title_en: page('/en/privacy/').title,
  privacy_body_zh: portable(page('/privacy-policy/').content), privacy_body_en: portable(page('/en/privacy/').content)
} }]
assert.equal(news.length, 6)
const articles = news.map(({ id, url, date, title, topics }) => {
  const item = wp.posts.find(p => p.id === id && p.lang === 'zh')
  const en = wp.posts.find(p => p.id === item.translationId && p.lang === 'en')
  assert.equal(item.title, title)
  assert.equal(item.path, decodeURI(new URL(url).pathname))
  assert.equal(item.date.slice(0, 10).replaceAll('-', '.'), date)
  assert.equal(item.date, en.date)
  assert.equal(en.translationId, item.id)
  return { slug: 'article-' + id, data: {
    title_zh: title, title_en: en.title, article_date: new Date(item.date.replace(' ', 'T') + '+08:00').toISOString(),
    english_enabled: true, topics: topics.map(t => ({ key: t.key, label_zh: t.label })),
    body_zh: portable(item.content), body_en: portable(en.content),
    original_id_zh: item.id, original_id_en: en.id, original_slug_zh: item.slug, original_slug_en: en.slug
  } }
})
assert.equal(articles.length * 2, wp.posts.length)
const records = { site_settings, homepages, site_pages, news: articles }
// Public layout strings for deciding whether to keep the approved line breaks.
const copy = {
  scenes: home.scenes, heading: home.heading, summary: home.summary, about_1: home.about_1, about_2: home.about_2,
  services: home.services, regions: homepages[0].data.regions
}
const outputs = { 'fixtures/site/records.json': { assets, records }, 'cms/site-copy.json': copy }
const check = process.argv.includes('--check')
if (!check) mkdirSync(file('fixtures/site/'), { recursive: true })
for (const [name, value] of Object.entries(outputs)) {
  const data = JSON.stringify(value, null, 2) + '\n'
  assert.doesNotMatch(data, /(?:127\.0\.0\.1|localhost|example\.invalid|測試市|nonce|token)/i)
  if (check) assert.equal(read(name), data, name)
  else writeFileSync(file(name), data)
}
if (check) {
  const { newsItems, renderBody } = await import('../src/site/content.ts')
  const flattened = node => node.nodeName === '#text' ? node.value : (node.childNodes ?? []).map(flattened).join('')
  const words = html => flattened(parseFragment(html)).replace(/\s+/g, '')
  const sourceRows = articles.map(row => ({ ...row.data, status: 'published' }))
  for (const lang of ['zh', 'en']) {
    const entries = newsItems(sourceRows, lang)
    assert.equal(entries.length, news.length)
    for (const [i, entry] of entries.entries()) {
      const post = wp.posts.find(p => p.id === entry.id && p.lang === lang)
      assert.equal(entry.url, post.path)
      assert.equal(entry.title, post.title)
      assert.equal(words(entry.content), words(post.content))
      assert.equal(entry.alternate, wp.posts.find(p => p.id === post.translationId).path)
      if (lang === 'zh') {
        assert.equal(entry.summary, news[i].summary)
        assert.deepEqual(entry.topics, news[i].topics)
      }
    }
    const privacy = page(lang === 'en' ? '/en/privacy/' : '/privacy-policy/')
    assert.equal(words(renderBody(site_pages[0].data['privacy_body_' + lang]).html), words(privacy.content))
  }
}
console.log({ check, media: Object.keys(assets).length, articles: articles.length, featured })
