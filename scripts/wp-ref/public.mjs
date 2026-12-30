// Local reference only. Use the publication rules in chia-lin-wp/scripts/mix-lab/export.php.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { read, snapshot, source as sql } from './snapshot.mjs'

const db = snapshot()
const defaults = 'chia-lin-wp/chia-lin/inc/site-info.php'
const defaultBlock = read(defaults).match(/function chln_contact_defaults\(\)\s*\{([^}]+)\}/)[1]
const contact = Object.fromEntries(['phone', 'fax', 'email', 'address'].map((key) => {
  const value = db.contact?.[key] ?? defaultBlock.match(new RegExp("'" + key + "'\\s*=>\\s*'([^']+)'"))[1]
  assert.ok(typeof value === 'string' && value.length > 0)
  return [key, value]
}))
const source = {
  sql, contact: db.contact ? 'wp_options/chln_contact' : defaults + '#chln_contact_defaults',
  media: '~/Local Sites/chia-lin-new/app/public/wp-content/uploads',
  permalinks: 'chia-lin-wp/scripts/mix-lab/manage.php + chia-lin-wp/site-catalog/acf-json',
}
const assigned = (id, kind) => (db.links.get(id) ?? []).filter((t) => t.kind === kind)
const one = (id, kind) => {
  const list = assigned(id, kind)
  assert.equal(list.length, 1, kind + ' on ' + id)
  return list[0]
}
const translation = (id, term = false) => {
  const lang = one(id, term ? 'term_language' : 'language').slug.replace(/^pll_/, '')
  assert.ok(['zh', 'en'].includes(lang))
  const { pair } = one(id, term ? 'term_translations' : 'post_translations')
  assert.equal(pair[lang], id)
  return { lang, translationId: lang === 'zh' ? pair.en : pair.zh }
}
const route = (lang, path) => ({
  path: decodeURIComponent((lang === 'en' ? '/en/' : '/') + path),
  encodedPath: (lang === 'en' ? '/en/' : '/') + path
})
const terms = [...db.tax.values()]
const category = ({ id, name, slug, parent, kind }) => {
  const { lang, translationId } = translation(id, true)
  const base = kind === 'drug_category' ? 'products/' : 'category/'
  const ancestor = parent ? terms.find((t) => t.id === parent && t.kind === kind) : null
  if (parent) assert.equal(ancestor.parent, 0)
  const path = base + (ancestor ? ancestor.slug + '/' : '') + slug + '/'
  return { id, lang, translationId, name, parent, slug: decodeURIComponent(slug), ...route(lang, path) }
}
const categories = terms.filter((t) => t.kind === 'drug_category').map(category)
const postCategories = terms.filter((t) => t.kind === 'category').map(category)
const images = [...db.attachments.values()].map(({ id, title, slug, mime, meta }) => {
  const { _wp_attached_file: file, _wp_attachment_image_alt: alt = '', width, height, sizes } = meta
  assert.match(file, /^\d{4}\/\d{2}\/[^/:\\]+\.(?:jpe?g|png|gif|webp|avif)$/i)
  assert.ok(existsSync(join(homedir(), source.media.slice(2), file)), 'Missing media ' + id)
  for (const size of Object.values(sizes ?? {})) {
    assert.match(size.file, /^[^/:\\]+\.(?:jpe?g|png|gif|webp|avif)$/i)
    assert.ok(existsSync(join(homedir(), source.media.slice(2), dirname(file), size.file)), 'Missing media size ' + id)
  }
  return { id, title, slug: decodeURIComponent(slug), file, path: '/wp-content/uploads/' + file, alt, mime, width, height, sizes }
})

const all = [...db.posts.values()]
const entries = (type) => all.filter((p) => p.type === type).map((p) => {
  const { id, title, content, date, slug, meta } = p
  const { lang, translationId } = translation(id)
  const path = [447, 2522].includes(id) ? '' : (type === 'drug' ? 'drug/' : '') + slug + '/'
  const categories = type === 'page' ? [] : [one(id, type === 'drug' ? 'drug_category' : 'category').id]
  const row = { id, lang, translationId, slug: decodeURIComponent(slug), ...route(lang, path), title, date, content, meta, categories }
  if (type === 'page') row.images = p.images
  if (type === 'drug') {
    row.code = meta.product_id.trim()
    assert.match(row.code, /^\d+$/)
    row.images = [...new Set([meta._thumbnail_id, ...(meta.extra_images ?? [])].filter(Boolean))]
    assert.ok(row.images.length)
  }
  for (const image of row.images ?? []) assert.ok(db.attachments.has(image))
  return row
})
const pages = entries('page')
const posts = entries('post').sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
const products = entries('drug').sort((a, b) => a.lang === b.lang ? b.id - a.id : a.lang === 'zh' ? -1 : 1)

// Menu locations are those registered for Polylang by the isolated WordPress fixture.
const locations = { 59: ['zh', 'primary'], 60: ['zh', 'footer'], 211: ['en', 'primary'], 212: ['en', 'footer'] }
const menus = terms.filter((t) => t.kind === 'nav_menu').map(({ id, name, slug }) => {
  const [lang, location] = locations[id]
  const items = all.filter((p) => p.type === 'nav_menu_item' && one(p.id, 'nav_menu').id === id).map((p) => {
    const m = p.meta
    const objectId = Number(m._menu_item_object_id)
    const type = m._menu_item_type
    const dest = type === 'taxonomy' ? categories.find((c) => c.id === objectId) : pages.find((entry) => entry.id === objectId)
    const title = p.title || dest?.name || dest?.title
    const path = type === 'custom' ? m._menu_item_url : dest?.path
    assert.ok(title && path && (type === 'custom' || dest.lang === lang))
    return {
      id: p.id, slug: decodeURIComponent(p.slug), title, path, type, objectId, order: p.order,
      parent: Number(m._menu_item_menu_item_parent), meta: m
    }
  }).sort((a, b) => a.order - b.order || a.id - b.id)
  for (const item of items) assert.ok(!item.parent || items.some((p) => p.id === item.parent))
  return { id, lang, name, slug: decodeURIComponent(slug), location, items }
})
for (const [rows, count] of [[categories, 43], [postCategories, 1], [pages, 4], [posts, 6], [products, 175]]) {
  for (const lang of ['zh', 'en']) assert.equal(rows.filter((row) => row.lang === lang).length, count)
  for (const row of rows) {
    const pair = rows.find((r) => r.id === row.translationId)
    assert.ok(pair && pair.translationId === row.id && row.lang !== pair.lang)
    if (row.parent) assert.equal(rows.find((r) => r.id === row.parent).translationId, pair.parent)
    if (row.code) {
      assert.equal(row.code, pair.code)
      assert.deepEqual(row.images, pair.images)
      assert.equal(categories.find((t) => t.id === row.categories[0]).translationId, pair.categories[0])
    }
  }
}
const routes = [...pages, ...posts, ...products, ...categories, ...postCategories]
assert.equal(new Set(routes.map((entry) => entry.path)).size, routes.length)
assert.equal(new Set(products.map((p) => p.code)).size, 175)
assert.equal(menus.length, 4)
assert.equal(menus.flatMap((m) => m.items).length, 44)
assert.equal(images.length, 216)
const output = { source, contact, pages, posts, products, categories, postCategories, menus, images }
const json = JSON.stringify(output, null, 2) + '\n'
const file = fileURLToPath(new URL('../../.local/wp-ref/public.json', import.meta.url))
mkdirSync(dirname(file), { recursive: true })
assert.equal(realpathSync(dirname(file)), dirname(file))
if (existsSync(file)) assert.equal(realpathSync(file), file)
if (process.argv.includes('--check')) assert.ok(readFileSync(file, 'utf8') === json, 'Public snapshot changed')
else writeFileSync(file, json)
console.log('Public snapshot', Object.fromEntries(Object.entries(output).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length])))
