import assert from 'node:assert/strict'
import test from 'node:test'
import { Kysely } from 'kysely'
import { handleContentCreate, handleContentGet, handleContentList, handleContentPublish, handleContentUnpublish, handleMediaCreate } from 'emdash'
import { runMigrations } from 'emdash/db'
import { createDialect } from 'emdash/db/sqlite'
import { applySeed, validateSeed } from 'emdash/seed'
import { provision } from '../scripts/provision.mjs'
import samples from '../fixtures/products.json' with { type: 'json' }
import seed from '../fixtures/legacy-seed.json' with { type: 'json' }

async function database(t, manifest = seed) {
  const db = new Kysely({ dialect: createDialect({ url: ':memory:' }) })
  t.after(() => db.destroy())
  await runMigrations(db)
  await applySeed(db, manifest, { includeContent: true })
  return db
}

function unpack(result) {
  assert.equal(result.success, true, result.error?.message)
  return result.data
}

// Adapt only the requests provision() uses. EmDash handles the real DB writes,
// reads and searches in memory. No web server, R2, credentials or D1 required.
function memoryApi(db) {
  const files = new Map()
  return async (path, method = 'GET', body) => {
    if (path === '/media') {
      const file = body.get('file')
      assert.equal(body.get('deduplicate'), 'true')
      if (!files.has(file.name)) {
        files.set(file.name, unpack(await handleMediaCreate(db, {
          filename: file.name, storageKey: file.name, size: file.size, mimeType: file.type
        })))
      }
      return files.get(file.name)
    }
    const [pathname, params] = path.split('?')
    const [, , collection, id, action] = pathname.split('/')
    if (method === 'POST' && !id) return unpack(await handleContentCreate(db, collection, body))
    if (method === 'POST' && action === 'publish') return unpack(await handleContentPublish(db, collection, id, body))
    assert.equal(method, 'GET')
    if (id) return unpack(await handleContentGet(db, collection, id, 'zh-TW', { includeDrafts: true }))
    const query = Object.fromEntries(new URLSearchParams(params))
    return unpack(await handleContentList(db, collection, { ...query, limit: Number(query.limit) }))
  }
}

test('六個集合使用單筆雙語欄位與四個參照，不建立原生分類、SEO 或 FTS', async t => {
  assert.deepEqual(validateSeed(seed), { valid: true, errors: [], warnings: [] })
  assert.equal(seed.defaultLocale, 'zh-TW')
  assert.equal(seed.settings.staging, true)
  const db = await database(t)
  const repeated = await applySeed(db, seed, { includeContent: true })
  assert.equal(repeated.collections.skipped, 6)
  assert.equal(repeated.fields.skipped, seed.collections.flatMap(c=>c.fields).length)
  assert.equal(repeated.taxonomies.terms, 0)
  const collections = await db.selectFrom('_emdash_collections').selectAll().execute()
  assert.ok(collections.every(c => c.has_seo === 0 && c.title_field === 'title_zh' && !JSON.parse(c.supports).includes('search')))
  const product = collections.find(c => c.slug === 'products')
  assert.deepEqual(JSON.parse(product.supports), ['drafts', 'revisions', 'preview'])
  assert.equal(product.url_pattern, '/products/{slug}/')
  const fields = await db.selectFrom('_emdash_fields').selectAll().execute()
  assert.equal(fields.filter(f => !f.translatable).length, 0)
  assert.equal(fields.filter(f => f.collection_id === product.id).length, 29)
  assert.equal(fields.find(f => f.collection_id===product.id && f.slug === 'english_enabled').default_value, 'false')
  const relations = await db.selectFrom('_emdash_relations').selectAll().orderBy('slug').execute()
  assert.deepEqual(relations.map(r => [r.parent_collection, r.child_collection, r.max_children_per_parent]), [
    ['homepages', 'products', null], ['product_categories', 'product_categories', 1], ['products', 'product_categories', null], ['products', 'products', null]
  ])
})

test('三品五類六圖可讀回並重跑，保留兩語文字、空值、規格及圖片順序', async t => {
  const db = await database(t)
  const api = memoryApi(db)
  const result = await provision(api)
  assert.deepEqual(await provision(api), result)
  const rows = await db.selectFrom('ec_products').selectAll().execute()
  assert.equal(rows.length, 3)
  assert.equal((await db.selectFrom('ec_product_categories').selectAll().execute()).length, 5)
  assert.equal((await db.selectFrom('_emdash_content_references').selectAll().execute()).length, 9)
  for (const sample of samples) {
    const row = rows.find(x => x.code === sample.code)
    assert.equal(row.slug, 'product-' + sample.code)
    assert.equal(row.locale, 'zh-TW')
    assert.equal(row.english_enabled, 1)
    assert.deepEqual(JSON.parse(row.gallery).map(x => '/samples/' + x.photo.filename), sample.gallery)
    for (const lang of ['zh', 'en']) {
      for (const [key, text] of Object.entries(sample[lang])) {
        if (key === 'slug') continue
        const field = key.replace('seoTitle', 'seo_title').replace('seoDescription', 'seo_description')
        assert.equal(row[field + '_' + lang], text)
      }
    }
  }
})

test('管理清單原生搜尋命中品號、健保碼、中英文品名、成分與規格', async t => {
  const db = await database(t)
  await provision(memoryApi(db))
  for (const [q, expected] of [
    ['81', ['81']], ['ac42570100', ['70']], ['A038776100', ['230', '81']],
    ['嘉胃樂', ['230', '81']], ['film-coated', ['230', '81']], ['22.36mg', ['70']], ['1000P', ['81']]
  ]) {
    const { items } = unpack(await handleContentList(db, 'products', { locale: 'zh-TW', q }))
    assert.deepEqual(items.map(x => x.data.code).sort(), expected, q)
  }
})

test('既有商品只重套預設 seed，無法替代欄位遷移或建立健保碼搜尋', async t => {
  const initial = structuredClone(seed)
  const fields = initial.collections.find(c => c.slug === 'products').fields
  for (const f of fields) f.searchable = f.slug === 'title_zh'
  const db = await database(t, initial)
  await provision(memoryApi(db))
  const query = async () => unpack(await handleContentList(db, 'products', { locale: 'zh-TW', q: 'AC42570100' })).items
  assert.equal((await query()).length, 0)
  const repeated = await applySeed(db, seed, { includeContent: true })
  assert.equal(repeated.fields.skipped, seed.collections.flatMap(c=>c.fields).length)
  const old = await db.selectFrom('_emdash_fields').select('searchable').where('slug', '=', 'nhi').executeTakeFirstOrThrow()
  assert.equal(old.searchable, 0)
  assert.equal((await query()).length, 0)
})

test('重跑初始化不會把已下架的樣本重新發布', async t => {
  const db = await database(t)
  const api = memoryApi(db)
  const { products } = await provision(api)
  const id = products['70']
  unpack(await handleContentUnpublish(db, 'products', id))
  await assert.rejects(provision(api), /published/)
  const { item } = await api('/content/products/' + id)
  assert.equal(item.status, 'draft')
})
