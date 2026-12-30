// Parse only the data in the checked-in 2026-12-28 backup. Never execute SQL or PHP.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

export const source = 'chia-lin-wp/backups/2026-12-28-before-home-scf.sql.gz'
export const root = new URL('../../../', import.meta.url)
export const read = (path) => readFileSync(new URL(path, root), 'utf8')
const fields = {
  drug: ['ingredient', 'specification', 'nhi_code', 'indication', 'dosage', 'notes', 'product_id', 'extra_images', '_thumbnail_id'],
  nav_menu_item: ['_menu_item_type', '_menu_item_menu_item_parent', '_menu_item_object_id', '_menu_item_object', '_menu_item_target', '_menu_item_classes', '_menu_item_xfn', '_menu_item_url'],
  page: ['_wp_page_template'],
  attachment: ['_wp_attached_file', '_wp_attachment_image_alt', '_wp_attachment_metadata'],
  post: []
}
const kinds = ['category', 'drug_category', 'nav_menu', 'language', 'term_language', 'post_translations', 'term_translations']

// As in chia-lin-2a-astro/scripts/data175.mjs, this mysqldump has VALUES lists on one line.
function* rows(input) {
  const escapes = { n: '\n', r: '\r', t: '\t', 0: '\0', Z: '\x1a', b: '\b' }
  let pos = 0
  while (pos < input.length) {
    assert.ok(input[pos++] === '(')
    const row = []
    do {
      if (input[pos] === "'") {
        const start = ++pos
        while (input[pos] !== "'") {
          if (input[pos] === '\\') pos++
          if (++pos >= input.length) throw Error('Truncated SQL string')
        }
        row.push(input.slice(start, pos++).replace(/\\(.)/gs, (_, c) => escapes[c] ?? c))
      } else {
        const start = pos
        while (pos < input.length && ![',', ')'].includes(input[pos])) pos++
        const value = input.slice(start, pos)
        assert.ok(/^(?:NULL|-?\d+)$/.test(value))
        row.push(value === 'NULL' ? null : Number(value))
      }
    } while (input[pos++] === ',')
    assert.ok(input[pos - 1] === ')')
    if (pos < input.length) assert.ok(input[pos++] === ',')
    yield row
  }
}

// Only plain PHP values are accepted. Lengths are bytes, including for multilingual text.
export function unpack(input) {
  const bytes = Buffer.from(input)
  let i = 0
  function consume(char) {
    assert.ok(bytes[i++] === char.charCodeAt(0), 'Unexpected PHP data')
  }
  function integer(sep) {
    const end = bytes.indexOf(sep, i)
    assert.ok(end > i)
    const value = Number(bytes.toString('ascii', i, end))
    assert.ok(Number.isSafeInteger(value))
    i = end + 1
    return value
  }
  function value(depth) {
    assert.ok(depth < 10)
    const kind = String.fromCharCode(bytes[i++])
    if (kind === 'N') {
      consume(';')
      return null
    }
    consume(':')
    if ('ib'.includes(kind)) return integer(';')
    const n = integer(':')
    assert.ok(n >= 0 && n <= bytes.length)
    if (kind === 's') {
      consume('"')
      const s = bytes.toString('utf8', i, i + n)
      i += n
      consume('"')
      consume(';')
      return s
    }
    assert.ok(kind === 'a', 'Unsupported serialized value')
    consume('{')
    const dict = Object.create(null)
    for (let j = 0; j < n; j++) {
      const key = value(depth + 1)
      assert.ok(typeof key === 'string' || typeof key === 'number')
      dict[key] = value(depth + 1)
    }
    consume('}')
    return dict
  }
  const result = value(0)
  assert.ok(i === bytes.length)
  return result
}

export function snapshot() {
  const data = gunzipSync(readFileSync(new URL(source, root))).toString('utf8')
  const select = function* (table) {
    const pattern = new RegExp('^INSERT INTO \\x60wp_' + table + '\\x60 VALUES (.+);$', 'gm')
    for (const [, line] of data.matchAll(pattern)) yield* rows(line)
  }
  const posts = new Map(), attachments = new Map(), terms = new Map(), tax = new Map(), links = new Map()
  let contact
  // Ignore all options other than the four public contact fields. This dump uses the theme defaults.
  for (const [, line] of data.matchAll(/^INSERT INTO \x60wp_options\x60 VALUES (.+);$/gm)) {
    if (!line.includes("'chln_contact'")) continue
    for (const [, name, raw] of rows(line)) {
      if (name !== 'chln_contact') continue
      const { phone, fax, email, address } = unpack(raw)
      contact = { phone, fax, email, address }
    }
  }
  for (const r of select('posts')) {
    assert.equal(r.length, 23)
    const [id, , date, , content, title, , status, , , password, slug, , , , , , , , order, type, mime] = r
    if (password !== '' || !Object.hasOwn(fields, type)) continue
    if (type === 'attachment') {
      if (status === 'inherit' && /^image\/(jpeg|png|webp|gif|avif)$/.test(mime)) {
        attachments.set(id, { id, title, slug, mime, meta: {} })
      }
    } else if (status === 'publish') {
      posts.set(id, { id, type, date, title, slug, content, order, meta: {} })
    }
  }
  const media = new Set([13])
  for (const post of posts.values()) {
    if (post.type !== 'page') continue
    post.images = []
    for (const [, attr] of post.content.matchAll(/<!--\s+wp:[^\s]+\s+(\{.*?\})\s*\/?-->/gs)) {
      const attrs = JSON.parse(attr)
      for (const key of ['image', 'imageMain', 'imageSub']) {
        const image = Number(attrs[key]?.id)
        if (!image) continue
        media.add(image)
        post.images.push(image)
      }
    }
  }
  for (const [, id, key, raw] of select('postmeta')) {
    const p = posts.get(id)
    if (!p || !fields[p.type].includes(key)) continue
    assert.ok(!Object.hasOwn(p.meta, key))
    if (key === '_thumbnail_id') {
      p.meta[key] = Number(raw)
      media.add(Number(raw))
    } else if (key === 'extra_images') {
      const ids = raw ? Object.values(unpack(raw)) : []
      assert.ok(ids.every((item) => Number.isSafeInteger(item) && item > 0))
      for (const image of ids) media.add(image)
      p.meta[key] = ids
    } else if (key === '_menu_item_classes') {
      p.meta[key] = raw ? Object.values(unpack(raw)).map((s) => s.replace(/%[0-9A-Fa-f]{2}/g, '').replace(/[^A-Za-z0-9_-]/g, '')) : []
    } else p.meta[key] = raw
  }
  for (const id of attachments.keys()) if (!media.has(id)) attachments.delete(id)
  for (const [, id, key, raw] of select('postmeta')) {
    if (!attachments.has(id) || !fields.attachment.includes(key)) continue
    const meta = attachments.get(id).meta
    if (key !== '_wp_attachment_metadata') meta[key] = raw
    else {
      const { width, height, sizes = {} } = unpack(raw)
      meta.width = width
      meta.height = height
      meta.sizes = {}
      for (const size of ['thumbnail', 'medium', 'medium_large', 'large', '1536x1536', '2048x2048']) {
        const v = sizes[size]
        if (v) meta.sizes[size] = { width: v.width, height: v.height, file: v.file, mime: v['mime-type'] }
      }
    }
  }
  for (const [id, name, slug] of select('terms')) terms.set(id, { id, name, slug })
  for (const [idx, id, kind, description, parent] of select('term_taxonomy')) {
    if (!kinds.includes(kind)) continue
    const t = { ...terms.get(id), kind, parent }
    if (kind.endsWith('_translations')) {
      const { zh, en } = unpack(description)
      const list = kind === 'post_translations' ? posts : terms
      if (!list.has(zh) || !list.has(en)) continue
      t.pair = { zh, en }
    }
    tax.set(idx, t)
  }
  for (const [id, idx] of select('term_relationships')) {
    const t = tax.get(idx)
    if (!t || !(t.kind.startsWith('term_') ? terms : posts).has(id)) continue
    if (!links.has(id)) links.set(id, [])
    links.get(id).push(t)
  }
  return { posts, attachments, tax, links, contact }
}
