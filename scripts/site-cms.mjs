// Local-only, after import175. Existing items are never updated. An interrupted
// create may be resumed only while the exact, untouched initial draft still exists.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { session, origin } from './local.mjs'
import fixtures from '../fixtures/site/records.json' with { type: 'json' }
import { collections } from '../cms/site.mjs'

const locale = 'zh-TW'
async function list(api, path) {
  const query = new URLSearchParams({ limit: '100' })
  if (path !== '/media') query.set('locale', locale)
  const items = new Map()
  while (true) {
    const page = await api(path + '?' + query)
    for (const item of page.items) {
      assert.ok(item.id && !items.has(item.id), path + ' pagination')
      items.set(item.id, item)
    }
    if (!page.nextCursor) return [...items.values()]
    assert.ok(page.items.length)
    query.set('cursor', page.nextCursor)
  }
}

async function images(api, readOnly, stats) {
  const known = new Map((await list(api, '/media')).map(item => [item.contentHash, item]))
  const result = new Map()
  for (const [name, expected] of Object.entries(fixtures.assets)) {
    assert.match(name, /^[\w-]+\.(webp|jpg)$/)
    const bytes = readFileSync(new URL('../public/mix/' + name, import.meta.url))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.sha256, name)
    const key = 'sha1:' + createHash('sha1').update(bytes).digest('hex')
    const type = name.endsWith('.jpg') ? 'image/jpeg' : 'image/webp'
    let item = known.get(key)
    if (!item) {
      assert.ok(!readOnly, 'Missing ' + name)
      const form = new FormData()
      form.set('file', new Blob([bytes], { type }), name)
      form.set('deduplicate', 'true')
      const uploaded = await api('/media', 'POST', form)
      item = uploaded.item
      if (!uploaded.deduplicated) stats.uploaded++
    }
    const { id, url, width, height, filename } = item
    assert.ok(id && filename && item.status === 'ready' && item.contentHash === key && item.size === bytes.length)
    assert.equal(item.mimeType, type)
    assert.match(url, /^\/_emdash\/api\/media\/file\/[\w-]+\.(jpg|webp)$/)
    result.set(name, { provider: 'local', id, url, width, height, filename, alt: expected.alt })
  }
  return result
}

function verify(item, payload) {
  const { data, slug, references } = payload
  assert.equal(item.slug, slug)
  assert.equal(item.locale, locale)
  const check = (actual, expected, key) => {
    if (expected?.provider === 'local') {
      assert.equal(actual?.id, expected.id, key)
      assert.equal(actual.alt ?? '', expected.alt, key)
    } else if (Array.isArray(expected)) {
      assert.equal(actual?.length, expected.length, key)
      expected.forEach((part, i) => check(actual[i], part, key + '.' + i))
    } else if (expected && typeof expected === 'object') {
      for (const [k, value] of Object.entries(expected)) check(actual?.[k], value, key + '.' + k)
    } else if (key.endsWith('.article_date')) assert.equal(Date.parse(actual), Date.parse(expected), key)
    else if (typeof expected === 'boolean') assert.ok(actual === expected || actual === Number(expected), key)
    else assert.equal(actual, expected, key)
  }
  check(item.data, data, slug)
  if (slug === 'global') assert.ok(!item.data.logo, 'Unexpected logo override')
  if (slug.startsWith('article-')) assert.ok(!item.data.summary_zh && !item.data.summary_en, 'Unexpected summary override')
  for (const [name, ids] of Object.entries(references ?? {})) {
    assert.deepEqual(item.references?.[name]?.children?.map(row => row.id), ids)
  }
}

export async function importSite(api, { readOnly = false } = {}) {
  const started = Date.now()
  const stats = { created: 0, resumed: 0, matched: 0, uploaded: 0 }
  const products = await list(api, '/content/products')
  const featured = fixtures.records.homepages[0].references.featured.map(code => {
    const matches = products.filter(p => p.data.code === code && p.locale === locale && p.status === 'published')
    assert.equal(matches.length, 1, 'Import catalogue first. Missing or duplicate code ' + code)
    return matches[0].id
  })
  const known = new Map()
  for (const { slug } of collections) {
    const rows = await list(api, '/content/' + slug)
    for (const item of rows) {
      assert.ok(fixtures.records[slug].some(r => r.slug === item.slug), 'Unexpected entry in ' + slug)
      assert.ok(!known.has(item.slug), 'Duplicate slug')
      known.set(item.slug, item)
    }
  }
  const media = await images(api, readOnly, stats)
  const records = structuredClone(fixtures.records)
  const home = records.homepages[0]
  home.references.featured = featured
  for (const slide of home.data.slides) {
    slide.desktop = media.get(slide.desktop)
    slide.mobile = media.get(slide.mobile)
  }
  for (const field of ['about_image_left', 'about_image_right']) home.data[field] = media.get(home.data[field])
  for (const [collection, rows] of Object.entries(records)) {
    const path = '/content/' + collection
    for (const payload of rows) {
      const prior = known.get(payload.slug)
      assert.ok(prior || !readOnly, 'Missing ' + payload.slug)
      const item = prior ?? (await api(path, 'POST', { ...payload, locale })).item
      const entry = path + '/' + item.id
      const current = await api(entry)
      verify(current.item, payload)
      let published = current.item
      if (published.status !== 'published') {
        assert.ok(!readOnly && current._rev && published.status === 'draft', 'Unpublished ' + payload.slug)
        if (prior) {
          assert.ok(!published.liveRevisionId && !published.publishedAt && !published.scheduledAt &&
            !published.draftRevisionId && published.createdAt === published.updatedAt, 'Edited draft ' + payload.slug)
          stats.resumed++
        } else stats.created++
        await api(entry + '/publish', 'POST', { _rev: current._rev })
        published = (await api(entry)).item
        verify(published, payload)
      } else stats.matched++
      assert.ok(published.status === 'published' && published.liveRevisionId && !published.draftRevisionId)
    }
  }
  return { ...stats, media: media.size, featured: featured.length, ms: Date.now() - started }
}

if (import.meta.main) {
  assert.equal(origin, 'http://localhost:4601')
  const args = process.argv.slice(2)
  assert.ok(!args.length || (args.length === 1 && args[0] === '--verify'), 'Expected [--verify]')
  const api = await session()
  try {
    const started = new Date().toISOString()
    const result = await importSite(api, { readOnly: !!args.length })
    console.log(JSON.stringify({ started, ended: new Date().toISOString(), ...result, requests: api.trace.length }, null, 2))
  } finally {
    await api('/auth/logout', 'POST', {})
  }
}
