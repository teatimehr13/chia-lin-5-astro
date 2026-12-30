// No server, database or authenticated session. These fixtures test client logic only.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { packages } from './data175.mjs'
import { import175, verify175 } from './import175.mjs'

const read = (path) => readFileSync(new URL('../' + path, import.meta.url))
const json = (path) => JSON.parse(read(path))
const products = json('fixtures/full/products.json')
const categories = json('fixtures/full/categories.json')
const source = json('evidence/source175.json')
const schema = json('fixtures/legacy-seed.json')
const byCode = (code) => products.find((p) => p.data.code === code)
const bySlug = (slug) => categories.find((c) => c.slug === slug)
const silent = () => {}

test('175 品號、43 分類及全部 29/4 欄均可對到 seed，主子關係有序且無循環', () => {
  assert.ok(source.demoOnly)
  for (const [slug, rows, fieldCount, count] of [
    ['products', products, 29, 175],
    ['product_categories', categories, 4, 43]
  ]) {
    const keys = schema.collections
      .find((c) => c.slug === slug)
      .fields.map((f) => f.slug)
      .sort()
    assert.equal(keys.length, fieldCount)
    assert.equal(rows.length, count)
    assert.equal(new Set(rows.map((row) => row.slug)).size, count)
    for (const [i, row] of rows.entries()) {
      assert.equal(row.data.rank, i + 1)
      assert.deepEqual([...Object.keys(row.data), ...Object.keys(row.references)].sort(), keys)
      assert.ok(row.data.title_zh && row.data.title_en)
      for (const [key, value] of Object.entries(row.data)) {
        if (key.endsWith('_en')) assert.doesNotMatch(value, /\p{Script=Han}/u)
      }
      if (slug === 'products') {
        assert.equal(row.slug, 'product-' + row.data.code)
        assert.equal(row.data.english_enabled, true)
        assert.deepEqual(row.references.related, [])
        const leaf = bySlug(row.references.categories.at(-1))
        assert.deepEqual(row.references.categories, [...leaf.references.parent, leaf.slug])
      } else {
        const parents = row.references.parent
        assert.ok(parents.length <= 1)
        if (parents.length) {
          const upper = bySlug(parents[0])
          assert.ok(upper.data.rank < row.data.rank)
          assert.deepEqual(upper.references.parent, [])
        }
      }
    }
  }
  assert.equal(categories.filter((row) => !row.references.parent.length).length, 10)
  assert.equal(products.filter((row) => row.references.categories.length === 2).length, 101)
  assert.equal(products.filter((row) => row.data.gallery.length > 1).length, 35)
  assert.equal(products.filter((row) => row.data.packs.length).length, 149)
  assert.equal(
    products.reduce((n, row) => n + row.data.packs.length, 0),
    166
  )
})

test('1B 六圖與三品內文均一致，分類沿用原樣本網址，81、230 分開保留', () => {
  const originals = json('fixtures/sources.json').products
  for (const sample of json('fixtures/products.json')) {
    const row = byCode(sample.code)
    for (const key of ['rank', 'nhi', 'code']) assert.equal(row.data[key], sample[key])
    assert.equal(row.slug, sample.zh.slug)
    for (const lang of ['zh', 'en']) {
      const { slug, seoTitle, seoDescription, ...text } = sample[lang]
      for (const [field, value] of Object.entries({ ...text, seo_title: seoTitle, seo_description: seoDescription })) {
        assert.equal(row.data[field + '_' + lang], value, sample.code + ' ' + field)
      }
    }
    const before = originals.find((p) => p.code === sample.code)
    const after = source.products.find((p) => p.code === sample.code)
    for (const key of ['zhPostId', 'enPostId', 'zhSlug', 'enSlug']) assert.equal(before[key], after[key])
    for (const [index, img] of before.images.entries()) {
      assert.equal(img.attachmentId, after.images[index].attachmentId)
      assert.equal(img.sha256, after.images[index].sha256)
      assert.ok(read('fixtures' + img.file).equals(read('fixtures/full/images/' + after.images[index].file)))
    }
  }
  assert.deepEqual(byCode('70').references.categories, ['nervous', 'antidepressants'])
  assert.deepEqual(byCode('81').references.categories, ['digestive', 'antacids'])
  assert.deepEqual(byCode('230').references.categories, ['otc'])
  assert.notDeepEqual(byCode('81').data.packs, byCode('230').data.packs)
})

test('欄位缺漏、無碼和混合代碼都有來源，複合包裝不猜，無商品關聯補值', () => {
  assert.equal(source.overrideNhi.length, 101)
  assert.equal(source.overrideNhi.filter((row) => !row.shared).length, 100)
  assert.equal(source.empty.nhi.count, 106)
  assert.equal(byCode('89').data.nhi, 'AC58828338')
  assert.equal(byCode('169').data.nhi, '6g-AC36858423')
  assert.equal(source.textOnlyPacks.length, 26)
  assert.deepEqual(packages('1000C(瓶) / 1000P(盒)').packs, [
    { amount: 1000, unit: 'C' },
    { amount: 1000, unit: 'P' }
  ])
  for (const value of [
    '',
    '60P(盒)/未知',
    '藍色-1000T(瓶)/白色-1000T(瓶).1000P(盒)',
    '6g/支(有外盒)(30支/大盒)',
    '20P(盒)(4P*5)；30T(瓶)'
  ]) {
    assert.deepEqual(packages(value).packs, [])
  }
  for (const [field, record] of Object.entries(source.empty)) {
    const empty = products.filter((p) => p.data[field] === '').map((p) => p.data.code)
    assert.deepEqual(record, { count: empty.length, codes: empty })
  }
  for (const { code, field, sql } of source.differences) assert.equal(byCode(code).data[field + '_zh'], sql)
  for (const { code, shared } of source.overrideNhi) assert.equal(byCode(code).data.nhi, shared)
  for (const { code } of source.textOnlyPacks) assert.deepEqual(byCode(code).data.packs, [])
})

// Implement only the session request/response contract in RAM. No direct data
// access or test-only route exists on the site. A lost response is simulated
// after accepting an upload or initial create, before returning the result.
function fakeSession() {
  const collections = { media: [], products: [], product_categories: [] }
  const trace = []
  const state = { collections, trace, interrupt: undefined }
  const accept = (key, index, row) => {
    if (state.interrupt === key + ':' + index) throw Error('lost response')
    return { item: structuredClone(row) }
  }
  state.api = async (path, method = 'GET', body) => {
    trace.push({ path, method })
    const [route, search] = path.split('?')
    const [key, id, action] = route.replace(/^\/(?:content\/)?/, '').split('/')
    const items = collections[key]
    if (method === 'GET' && !id) {
      const params = new URLSearchParams(search)
      const cursor = Number((params.get('cursor') ?? '0').split('+')[0])
      const limit = Number(params.get('limit'))
      assert.ok(limit && limit <= 100)
      if (key !== 'media') assert.equal(params.get('locale'), 'zh-TW')
      if (cursor) assert.equal(params.get('cursor'), cursor + '+/=')
      const nextCursor = cursor + limit < items.length ? cursor + limit + '+/=' : undefined
      return {
        items: structuredClone(items.slice(cursor, cursor + limit)),
        nextCursor,
        [key === 'media' ? 'totalCount' : 'total']: items.length
      }
    }
    if (method === 'POST' && !id) {
      const item = { id: key + '-' + (items.length + 1) }
      if (key === 'media') {
        assert.equal(body.get('deduplicate'), 'true')
        const file = body.get('file')
        assert.ok(file.size > 0)
        const contentHash =
          'sha1:' +
          createHash('sha1')
            .update(new Uint8Array(await file.arrayBuffer()))
            .digest('hex')
        assert.ok(!items.some((old) => old.contentHash === contentHash))
        Object.assign(item, {
          filename: file.name,
          contentHash,
          mimeType: file.type,
          size: file.size,
          status: 'ready',
          url: '/_emdash/api/media/file/' + file.name
        })
      } else {
        assert.ok(!items.some((old) => old.slug === body.slug))
        const references = Object.fromEntries(
          Object.entries(body.references).map(([name, ids]) => [name, { children: ids.map((id) => ({ id })) }])
        )
        Object.assign(item, {
          ...structuredClone(body),
          references,
          status: 'draft',
          createdAt: 'start',
          updatedAt: 'start'
        })
        if (key === 'products') {
          item.data.english_enabled = 1
          if (!item.data.nhi) item.data.nhi = null
          if (!item.data.packs.length) item.data.packs = null
        }
      }
      items.push(item)
      return accept(key, items.length, item)
    }
    const item = items.find((row) => row.id === id)
    assert.ok(item)
    if (method === 'GET') return { item: structuredClone(item), _rev: 'rev-' + id }
    assert.equal(action, 'publish')
    assert.equal(method, 'POST')
    assert.equal(item.status, 'draft')
    assert.equal(body._rev, 'rev-' + id)
    Object.assign(item, { status: 'published', liveRevisionId: 'live-' + id, updatedAt: 'published' })
    return accept('publish-' + key, items.length, item)
  }
  return state
}

test('模擬遺失媒體與草稿及已發布回應，跨 100 筆續跑、完整回讀、空重跑與異動阻擋', async () => {
  const state = fakeSession()
  await assert.rejects(verify175(state.api, silent), /Missing media/)
  assert.ok(state.trace.every((t) => t.method === 'GET'))
  for (const point of ['media:106', 'product_categories:16', 'products:112', 'publish-products:156']) {
    state.interrupt = point
    await assert.rejects(import175(state.api, silent), /lost response/)
  }
  state.interrupt = undefined
  const result = await import175(state.api, silent)
  assert.equal(result.stats.created, 19)
  assert.equal(result.stats.matched, 199)
  assert.equal(result.mediaCount, 211)
  assert.equal(Object.keys(result.categories).length, 43)
  assert.equal(Object.keys(result.products).length, 175)
  const { products, media } = state.collections
  assert.equal(
    products.find((p) => p.data.code === '92').data.photo.id,
    products.find((p) => p.data.code === '193').data.photo.id
  )
  assert.equal(media.length, 211)
  state.trace.length = 0
  for (const op of [import175, verify175]) {
    const rerun = await op(state.api, silent)
    assert.deepEqual(rerun.stats, { created: 0, resumed: 0, matched: 218, uploaded: 0 })
    assert.deepEqual(rerun.products, result.products)
    assert.deepEqual(rerun.categories, result.categories)
  }
  assert.ok(state.trace.some((t) => t.path.startsWith('/content/products?') && t.path.includes('cursor=')))
  assert.ok(state.trace.some((t) => t.path.startsWith('/media?') && t.path.includes('cursor=200')))
  products[150].data.notes_zh = 'edited'
  await assert.rejects(import175(state.api, silent), /notes_zh/)
  products[150].data.notes_zh = byCode(products[150].data.code).data.notes_zh
  Object.assign(products[150], { status: 'draft', draftRevisionId: 'manual-change' })
  await assert.rejects(import175(state.api, silent), /Edited or withdrawn draft/)
  assert.ok(state.trace.every((t) => t.method === 'GET'))
})
