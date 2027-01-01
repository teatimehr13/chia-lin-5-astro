import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Kysely } from 'kysely'
import { createDialect } from 'emdash/db/sqlite'
import { runMigrations } from 'emdash/db'
import { applySeed, validateSeed } from 'emdash/seed'
import { handleContentCreate, handleContentGet, handleContentList, handleContentPublish,
  handleContentUnpublish, handleMediaCreate } from 'emdash'
import seed from '../fixtures/legacy-seed.json' with { type: 'json' }
import { collections } from '../cms/site.mjs'
import currentSeed from '../cms/seed.json' with {type:'json'}
import fixture from '../fixtures/site/records.json' with { type: 'json' }
import { importSite } from './site-cms.mjs'
import { settings, homeContent, newsItems, renderBody } from '../src/site/content.ts'

function unpack(result) {
  assert.equal(result.success, true, JSON.stringify(result.error))
  return result.data
}

async function memory(t) {
  const db = new Kysely({ dialect: createDialect({ url: ':memory:' }) })
  t.after(() => db.destroy())
  await runMigrations(db)
  await applySeed(db, seed, { includeContent: true })
  const files = []
  async function api(path, method = 'GET', payload) {
    const [address, query] = path.split('?')
    if (address === '/media') {
      if (method === 'GET') return { items: files }
      const file = payload.get('file')
      assert.equal(payload.get('deduplicate'), 'true')
      const contentHash = 'sha1:' + createHash('sha1').update(Buffer.from(await file.arrayBuffer())).digest('hex')
      const { item } = unpack(await handleMediaCreate(db, {
        filename: file.name, mimeType: file.type, storageKey: file.name, size: file.size, contentHash
      }))
      const entry = { ...item, url: '/_emdash/api/media/file/' + file.name }
      files.push(entry)
      return { item: entry }
    }
    const [, , collection, id, action] = address.split('/')
    if (method === 'GET' && !id) {
      const params = Object.fromEntries(new URLSearchParams(query))
      return unpack(await handleContentList(db, collection, { ...params, limit: Number(params.limit) }))
    }
    if (method === 'GET') return unpack(await handleContentGet(db, collection, id, 'zh-TW', { includeDrafts: true }))
    assert.equal(method, 'POST')
    if (action === 'publish') return unpack(await handleContentPublish(db, collection, id, payload))
    assert.ok(!id)
    return unpack(await handleContentCreate(db, collection, payload))
  }
  // Only the eight product keys needed by the home reference are present in this in-memory DB.
  for (const code of fixture.records.homepages[0].references.featured) {
    const { item, _rev } = await api('/content/products', 'POST', {
      locale: 'zh-TW', slug: 'product-' + code, data: { title_zh: code, code }
    })
    await api('/content/products/' + item.id + '/publish', 'POST', { _rev })
  }
  return { db, api }
}

test('非商品四組欄位與整合 seed 相同，保留原生雙語修訂、媒體、重複列、精選商品關聯', () => {
  const original=structuredClone(collections)
  // The archived import predates native dashboard preferences.
  for(const c of original)delete c.admin.quickCreate
  original.find(c=>c.slug==='homepages').fields.find(f=>f.slug==='featured').label='精選品項（依順序顯示前八件）'
  assert.deepEqual(seed.collections.filter(c => collections.some(s => s.slug === c.slug)), original)
  assert.equal(collections.find(c=>c.slug==='homepages').fields.find(f=>f.slug==='featured').label,'精選品項')
  assert.deepEqual(validateSeed(seed), { valid: true, errors: [], warnings: [] })
})

test('新站套用原生商品列表欄位，控制台僅關閉三個固定頁快速新增',async t=>{
  const db=new Kysely({dialect:createDialect({url:':memory:'})})
  t.after(()=>db.destroy())
  await runMigrations(db)
  await applySeed(db,currentSeed,{includeContent:false})
  const rows=await db.selectFrom('_emdash_collections').select(['slug','admin_config']).execute()
  const admin=Object.fromEntries(rows.map(r=>[r.slug,JSON.parse(r.admin_config ?? '{}')]))
  assert.equal(rows.length,7)
  assert.deepEqual(admin.products.listColumns,['code','nhi','rank'])
  assert.deepEqual(Object.keys(admin).filter(slug=>admin[slug].quickCreate===false).sort(),['homepages','site_pages','site_settings'])
  for(const c of collections)assert.deepEqual(admin[c.slug],c.admin)
  assert.ok(await db.selectFrom('_emdash_fields').select('slug').where('collection_id','=',db.selectFrom('_emdash_collections').select('id').where('slug','=','products')).where('slug','=','english_enabled').executeTakeFirst())
})

test('原生記憶體 SQLite 匯入、唯讀比對、重跑不覆寫，已下架內容不重發', async t => {
  const { db, api } = await memory(t)
  const { ms, ...first } = await importSite(api)
  assert.deepEqual(first, { created: 9, resumed: 0, matched: 0, uploaded: 12, media: 12, featured: 8 })
  assert.ok(ms > 0)
  const { ms: _, ...verify } = await importSite((path, ...args) => {
    assert.equal(args.length, 0)
    return api(path)
  }, { readOnly: true })
  assert.deepEqual(verify, { created: 0, resumed: 0, matched: 9, uploaded: 0, media: 12, featured: 8 })
  const { item } = await api('/content/news/article-2512')
  unpack(await handleContentUnpublish(db, 'news', item.id))
  await assert.rejects(importSite(api), /Edited draft/)
  assert.equal((await api('/content/news/article-2512')).item.status, 'draft')
})

test('共用導覽拖曳順序、兩語地址、主圖替代文字與獨立手機圖沿用已發布值', () => {
  const data = structuredClone(fixture.records.site_settings[0].data)
  const nav = settings(data, 'zh').nav.map(row => row.key)
  assert.deepEqual(nav, ['about', 'service', 'products', 'area', 'news', 'contact'])
  data.navigation.reverse()
  data.navigation.push({ section: 'https://example.invalid', label_zh: '不應出現' })
  data.logo = { url: 'https://example.invalid/file.png' }
  assert.deepEqual(settings(data, 'zh').nav.map(row => row.key), nav.reverse())
  assert.equal(settings(data, 'zh').logo, '')
  assert.equal(settings(data, 'en').info.address, data.address_en)
  const row = structuredClone(fixture.records.homepages[0].data)
  row.status = 'published'
  row.slides[0].desktop = { meta: { storageKey: 'landscape.webp' } }
  row.slides[0].mobile = { url: '/_emdash/api/media/file/portrait.webp' }
  row.slides[0].alt_zh = '圖片文字'
  const main = homeContent(row, 'zh', data.address, [])
  assert.equal(main.slides.length, 5)
  assert.equal(main.slides[0].desktop, '/_emdash/api/media/file/landscape.webp')
  assert.equal(main.slides[0].mobile, '/_emdash/api/media/file/portrait.webp')
  assert.equal(main.slides[0].alt, '圖片文字')
  assert.ok(Object.values(main.unchanged).every(Boolean))
  assert.ok(main.services.length === 4 && main.services.every(s => s.unchanged))
  assert.ok(main.regions.length === 3 && main.regions.every(r => r.unchanged))
  const en = homeContent(row, 'en', data.address_en, [])
  assert.equal(en.regions[0].description, data.address_en)
  assert.deepEqual(en.regions.map(r => r.name), ['Sanchong HQ', 'Taichung', 'Kaohsiung'])
  assert.ok(en.services.every(s => !s.unchanged && s.title && s.summary))
  row.heading_zh = '修訂測試'
  row.regions[1].description_zh = '更新據點說明'
  assert.equal(homeContent(row, 'zh', data.address, []).unchanged.heading, false)
  assert.equal(homeContent(row, 'zh', data.address, []).regions[1].short, '更新據點說明')
})

test('六組新聞雙向互連，英文停用、草稿、非法路徑及日期過濾，範例標籤只用原文', () => {
  const rows = fixture.records.news.map(({ slug, data }) => ({ ...data, slug, status: 'published' }))
  const list = newsItems(rows, 'zh'), en = newsItems(rows, 'en')
  assert.equal(list.length, 6)
  assert.equal(en.length, 6)
  assert.ok(list.every((post, i) => post.alternate === en[i].url && en[i].alternate === post.url))
  assert.equal(list[5].url, '/【示範】颱風期間配送調整說明/')
  assert.equal(list[0].date, '2026.10.22')
  assert.equal(list[0].summary.length, 61)
  assert.equal(list[0].topics[0].key, 'shipping')
  assert.equal(en[0].topics.length, 0)
  assert.equal(en[0].summary.split(' ').length, 60)
  rows[0].english_enabled = false
  rows[1].status = 'draft'
  rows[2].article_date = 'not-a-date'
  rows[3].original_slug_zh = '../../test'
  assert.equal(newsItems(rows, 'zh').length, 3)
  assert.equal(newsItems(rows, 'en').length, 3)
  assert.equal(newsItems(rows, 'zh')[0].alternate, '')
  const article = { ...rows[4], original_id_zh: null, original_slug_zh: '', slug: 'new', id: 'new-id' }
  const [fresh] = newsItems([article], 'zh')
  assert.equal(fresh.url, '/new/')
  assert.ok(Number.isSafeInteger(fresh.id))
})

test('隱私頁保留標題、清單、粗體與信箱，儲存的 HTML、可執行連結與外部嵌入不進入頁面', () => {
  const pages = fixture.records.site_pages[0].data
  for (const lang of ['zh', 'en']) {
    const { html } = renderBody(pages['privacy_body_' + lang])
    assert.equal(html.match(/<h2>/g).length, 8)
    assert.equal(html.match(/<ul>/g).length, 4)
    assert.equal(html.match(/<li>/g).length, 10)
    assert.equal(html.match(/<strong>/g).length, 2)
    assert.ok(html.includes('href="mailto:' + fixture.records.site_settings[0].data.email + '"'))
  }
  const { html } = renderBody([
    { _type: 'html', html: '<script>test()</script>' },
    { _type: 'block', style: 'script', markDefs: [{ _key: 'link', _type: 'link', href: 'javascript:test()' }],
      children: [{ _type: 'span', text: '<img src="test">', marks: ['link'] }] }
  ])
  assert.equal(html, '<p>&lt;img src=&quot;test&quot;&gt;</p>')
})
