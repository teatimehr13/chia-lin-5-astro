// Local 2A only. Use the empty 175-product lab, never the three-sample lab.
// POST for new content, matching never-edited initial drafts and new media only.
// Existing published data is compared but never updated or republished.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { base, origin, session } from './local.mjs'

const groups = '/content/product_categories'
const locale = 'zh-TW'
const json = (path) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'))

function inputs() {
  const categories = json('fixtures/full/categories.json')
  const products = json('fixtures/full/products.json')
  const source = json('evidence/source175.json')
  const assets = new Map()
  for (const [key, rows] of Object.entries({ categories, products })) {
    const digest = createHash('sha256')
      .update(JSON.stringify(rows, null, 2) + '\n')
      .digest('hex')
    assert.equal(digest, source.fixtureSha256[key], 'Fixture changed since offline extraction: ' + key)
  }
  assert.equal(categories.length, 43)
  assert.equal(products.length, 175)
  assert.equal(source.products.length, 175)
  assert.equal(new Set(products.map((p) => p.data.code)).size, 175)
  assert.equal(new Set(categories.map((p) => p.slug)).size, 43)
  for (const [i, row] of products.entries()) {
    const { images, code } = source.products[i]
    assert.equal(row.data.code, code)
    assert.equal(row.slug, 'product-' + code)
    assert.equal(row.data.photo, images[0].file)
    assert.deepEqual(
      row.data.gallery,
      images.map(({ file }) => ({ photo: file }))
    )
    for (const { file, sha256 } of images) {
      assert.match(file, /^\d+-\d+\.(jpg|webp|png)$/)
      const bytes = readFileSync(new URL('../fixtures/full/images/' + file, import.meta.url))
      assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, file)
      const type = file.endsWith('.jpg') ? 'image/jpeg' : 'image/' + file.split('.').at(-1)
      // Match the exact digest format used by EmDash's media deduplication API.
      const key = 'sha1:' + createHash('sha1').update(bytes).digest('hex')
      if (!assets.has(key)) assets.set(key, { file, files: [], bytes, type, sha256 })
      assert.equal(assets.get(key).sha256, sha256)
      assets.get(key).files.push(file)
    }
  }
  assert.equal(assets.size, 211)
  return { categories, products, assets }
}

async function list(api, path) {
  const items = [],
    seen = new Set()
  const query = new URLSearchParams({ limit: '100' })
  if (path !== '/media') query.set('locale', locale)
  let cursor
  do {
    if (cursor) query.set('cursor', cursor)
    const page = await api(path + '?' + query)
    for (const item of page.items) {
      assert.ok(item.id && !seen.has(item.id), 'Repeated item in ' + path)
      seen.add(item.id)
      items.push(item)
    }
    cursor = page.nextCursor
    assert.ok(!cursor || page.items.length, 'Empty page with a cursor in ' + path)
    if (!cursor && Number.isInteger(page.total ?? page.totalCount)) {
      assert.equal(items.length, page.total ?? page.totalCount, path + ' pagination')
    }
  } while (cursor)
  return items
}

async function existing(api, path, expected) {
  const rows = new Map()
  for (const item of await list(api, path)) {
    const match = expected.find((row) => row.slug === item.slug)
    assert.ok(match && !rows.has(item.slug), 'Unexpected or duplicate ' + path + ' slug ' + item.slug)
    assert.equal(item.locale, locale)
    assert.equal(item.data.title_zh, match.data.title_zh, item.slug)
    assert.equal(item.data.title_en, match.data.title_en, item.slug)
    assert.equal(item.data.rank, match.data.rank, item.slug)
    if (path === base) assert.equal(item.data.code, match.data.code, item.slug)
    rows.set(item.slug, item)
  }
  return rows
}

function verify(item, expected) {
  const { slug, data, references } = expected
  assert.equal(item.slug, slug)
  assert.equal(item.locale, locale)
  for (const [key, value] of Object.entries(data)) {
    const actual = item.data[key]
    const label = slug + ' ' + key
    if (key === 'photo') assert.equal(actual?.id, value.id, label)
    else if (key === 'gallery')
      assert.deepEqual(
        actual?.map((row) => row.photo.id),
        value.map((row) => row.photo.id),
        label
      )
    else if (key === 'english_enabled') assert.ok(actual === value || actual === Number(value), label)
    else if (value === '') assert.equal(actual ?? '', '', label)
    else if (key === 'packs') assert.deepEqual(actual ?? [], value, label)
    else assert.deepEqual(actual, value, label)
  }
  for (const [key, values] of Object.entries(references)) {
    assert.deepEqual(item.references?.[key]?.children?.map((row) => row.id) ?? [], values, slug + ' ' + key)
  }
}

async function run(api, readOnly, log) {
  const start = performance.now()
  const { categories, products, assets } = inputs()
  const stats = { created: 0, resumed: 0, matched: 0, uploaded: 0 }
  const elapsed = () => Math.round(performance.now() - start)
  function progress(type, n, total) {
    if (n % 25 === 0 || n === total) log(type + ' ' + n + '/' + total + ' (' + (elapsed() / 1000).toFixed(1) + 's)')
  }
  const knownCategories = await existing(api, groups, categories)
  const knownProducts = await existing(api, base, products)
  const available = new Map((await list(api, '/media')).map((item) => [item.contentHash, item]))
  const media = new Map(),
    categoryIds = {},
    productIds = {}
  let n = 0
  for (const [hash, { file, files, bytes, type }] of assets) {
    let item = available.get(hash)
    if (!item) {
      assert.ok(!readOnly, 'Missing media ' + file)
      const form = new FormData()
      form.set('file', new Blob([bytes], { type }), file)
      form.set('deduplicate', 'true')
      const result = await api('/media', 'POST', form)
      item = result.item
      if (!result.deduplicated) stats.uploaded++
    }
    const { id, url, width, height, filename } = item
    assert.equal(item.status, 'ready', file)
    assert.equal(item.contentHash, hash, file)
    assert.equal(item.mimeType, type, file)
    assert.equal(item.size, bytes.length, file)
    assert.match(url, /^\/_emdash\/api\/media\/file\/[\w-]+\.(jpg|webp|png)$/)
    assert.ok(id && filename)
    for (const name of files) media.set(name, { provider: 'local', id, url, width, height, filename })
    progress('images', ++n, assets.size)
  }
  assert.equal(media.size, 212)
  const mediaCount = new Set([...media.values()].map((item) => item.id)).size
  assert.equal(mediaCount, assets.size)

  async function save(path, known, expected) {
    const { slug } = expected
    const prior = known.get(slug)
    assert.ok(prior || !readOnly, 'Missing ' + slug)
    const entry = prior ?? (await api(path, 'POST', { ...expected, locale })).item
    assert.equal(entry.slug, slug)
    const address = path + '/' + entry.id
    let { item, _rev } = await api(address)
    assert.equal(item.id, entry.id)
    verify(item, expected)
    if (item.status !== 'published') {
      assert.ok(!readOnly && _rev && item.status === 'draft', 'Unexpected status on ' + slug)
      // A prior published or edited draft is never a resumable import.
      if (prior) {
        assert.ok(
          !item.liveRevisionId &&
            !item.publishedAt &&
            !item.scheduledAt &&
            !item.draftRevisionId &&
            item.createdAt === item.updatedAt,
          'Edited or withdrawn draft ' + slug
        )
        stats.resumed++
      } else stats.created++
      await api(address + '/publish', 'POST', { _rev })
      item = (await api(address)).item
      assert.equal(item.id, entry.id)
      verify(item, expected)
    } else stats.matched++
    assert.ok(
      item.status === 'published' && item.liveRevisionId && !item.draftRevisionId,
      'Unverified publication ' + slug
    )
    return item.id
  }

  for (const [index, { slug, data, references }] of categories.entries()) {
    const parent = references.parent.map((key) => categoryIds[key])
    assert.ok(parent.every(Boolean), slug)
    categoryIds[slug] = await save(groups, knownCategories, { slug, data, references: { parent } })
    progress('categories', index + 1, categories.length)
  }
  for (const [index, row] of products.entries()) {
    const { code, photo, gallery } = row.data
    const data = {
      ...row.data,
      photo: media.get(photo),
      gallery: gallery.map((v) => ({ photo: media.get(v.photo) }))
    }
    const ids = row.references.categories.map((key) => categoryIds[key])
    assert.ok(ids.length && ids.every(Boolean), row.slug)
    assert.deepEqual(row.references.related, [])
    productIds[code] = await save(base, knownProducts, {
      slug: row.slug,
      data,
      references: { categories: ids, related: [] }
    })
    progress('products', index + 1, products.length)
  }
  // Exercise both pages for products and all three for media even on a new lab.
  for (const [path, rows] of [
    [groups, categories],
    [base, products]
  ]) {
    const result = await existing(api, path, rows)
    assert.equal(result.size, rows.length, path)
    for (const item of result.values()) {
      assert.equal(item.status, 'published', item.slug)
      assert.equal(item.id, path === base ? productIds[item.data.code] : categoryIds[item.slug])
    }
  }
  const finalMedia = new Map((await list(api, '/media')).map((item) => [item.id, item]))
  for (const [hash, { file }] of assets) {
    const item = finalMedia.get(media.get(file).id)
    assert.equal(item?.contentHash, hash, file)
    assert.equal(item.status, 'ready', file)
  }
  return { products: productIds, categories: categoryIds, mediaCount, stats, ms: elapsed() }
}

export async function import175(api, log = console.log) {
  return run(api, false, log)
}

export async function verify175(api, log = console.log) {
  return run(api, true, log)
}

if (import.meta.main) {
  assert.equal(origin, 'http://localhost:4601')
  const args = process.argv.slice(2)
  assert.ok(!args.length || (args.length === 1 && args[0] === '--verify'), 'Expected [--verify]')
  const api = await session({ setup: args.length === 0 })
  try {
    const result = await (args.length ? verify175 : import175)(api)
    console.log({
      products: Object.keys(result.products).length,
      categories: Object.keys(result.categories).length,
      media: result.mediaCount,
      stats: result.stats,
      ms: result.ms,
      requests: api.trace.length
    })
  } finally {
    await api('/auth/logout', 'POST', {})
  }
}
