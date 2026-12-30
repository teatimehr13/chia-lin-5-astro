// Only the local 2A development site is initialized. Never publish an existing draft.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import samples from '../fixtures/products.json' with { type: 'json' }
import { base, origin, session } from './local.mjs'

const categories = [
  ['otc', '嘉林藥品OTC', 'OTC'],
  ['digestive', '消化系統藥物', 'Digestive system'],
  ['antacids', '制酸、解痙、抗潰瘍劑', 'Antacids, antispasmodics and antiulcer agents', 'digestive'],
  ['nervous', '神經系統藥物', 'Nervous system'],
  ['antidepressants', '抗憂鬱劑', 'Antidepressants', 'nervous']
]

// Keep the two specifications verbatim. Do not infer package data from the translated prose.
const packs = {
  81: [[1000, 'T'], [1000, 'P'], [20, 'P']],
  230: [[20, 'P']],
  70: [[1000, 'C']]
}

function productData(sample, media) {
  const { code, nhi, rank, photo, gallery } = sample
  const data = {
    code, nhi, rank, photo: media.get(photo),
    gallery: gallery.map(path => ({ photo: media.get(path) })),
    packs: packs[code].map(([amount, unit]) => ({ amount, unit })),
    english_enabled: true
  }
  for (const lang of ['zh', 'en']) {
    const { slug, seoTitle, seoDescription, ...text } = sample[lang]
    for (const [field, value] of Object.entries(text)) data[field + '_' + lang] = value
    data['seo_title_' + lang] = seoTitle
    data['seo_description_' + lang] = seoDescription
  }
  return data
}

function verify(item, { slug, data, references }) {
  assert.equal(item.slug, slug)
  assert.equal(item.locale, 'zh-TW')
  assert.equal(item.status, 'published')
  for (const [key, value] of Object.entries(data)) {
    const actual = item.data[key]
    const label = slug + ' ' + key
    if (key === 'photo') assert.equal(actual.id, value.id, label)
    else if (key === 'gallery') assert.deepEqual(actual.map(x => x.photo.id), value.map(x => x.photo.id), label)
    else if (key === 'english_enabled') assert.ok(actual === true || actual === 1, label)
    else assert.deepEqual(actual, value, label)
  }
  for (const [field, ids] of Object.entries(references)) {
    assert.deepEqual(item.references?.[field]?.children.map(x => x.id) ?? [], ids, slug + ' ' + field)
  }
}

async function collection(api, path) {
  const { items } = await api(path + '?limit=100&locale=zh-TW')
  return async (slug, data, references) => {
    const body = { slug, locale: 'zh-TW', data, references }
    const existing = items.find(x => x.slug === slug)
    const entry = existing ?? (await api(path, 'POST', body)).item
    assert.equal(entry.slug, slug)
    const address = path + '/' + entry.id
    if (!existing) {
      const { _rev } = await api(address)
      assert.ok(_rev)
      await api(address + '/publish', 'POST', { _rev })
    }
    const { item } = await api(address)
    verify(item, body)
    return item.id
  }
}

export async function provision(api) {
  const saveCategory = await collection(api, '/content/product_categories')
  const saveProduct = await collection(api, base)
  const categoryIds = {}
  const byLabel = new Map()
  for (const [index, [slug, title_zh, title_en, parent]] of categories.entries()) {
    const data = { title_zh, title_en, rank: index + 1 }
    categoryIds[slug] = await saveCategory(slug, data, { parent: parent ? [categoryIds[parent]] : [] })
    byLabel.set(title_zh, categoryIds[slug])
  }

  const media = new Map()
  for (const path of new Set(samples.flatMap(p => p.gallery))) {
    assert.match(path, /^\/samples\/\d+-\d+\.(jpg|webp)$/)
    const bytes = readFileSync(new URL('../fixtures' + path, import.meta.url))
    const type = path.endsWith('.webp') ? 'image/webp' : 'image/jpeg'
    const form = new FormData()
    form.set('file', new Blob([bytes], { type }), basename(path))
    form.set('deduplicate', 'true')
    const { item } = await api('/media', 'POST', form)
    assert.equal(item.status, 'ready')
    const { id, url, width, height, filename } = item
    media.set(path, { provider: 'local', id, url, width, height, filename })
  }
  assert.equal(new Set([...media.values()].map(x => x.id)).size, 6)

  const productIds = {}
  for (const sample of samples) {
    const { code, category, subcategory } = sample
    const references = {
      categories: [category, subcategory].filter(Boolean).map(name => byLabel.get(name)),
      related: code === '81' ? [] : [productIds['81']]
    }
    assert.ok([...references.categories, ...references.related].every(Boolean))
    assert.equal(sample.zh.slug, 'product-' + code)
    productIds[code] = await saveProduct(sample.zh.slug, productData(sample, media), references)
  }
  return { products: productIds, categories: categoryIds, mediaCount: media.size }
}

if (import.meta.main) {
  assert.equal(origin, 'http://localhost:4601')
  const api = await session({ setup: true, origin: 'http://localhost:4622' })
  try {
    const { products, categories, mediaCount } = await provision(api)
    console.log('2A 本機讀回', Object.keys(products).length, '筆商品', Object.keys(categories).length, '筆分類', mediaCount, '張圖片')
  } finally {
    await api('/auth/logout', 'POST', {})
  }
}
