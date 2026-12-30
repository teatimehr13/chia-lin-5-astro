// Offline extraction. Read only the five catalogue-bearing tables in the saved SQL.
// No SQL is executed. No WordPress, D1, R2 or HTTP connection is opened.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const root = fileURLToPath(new URL('../../', import.meta.url))
const output = fileURLToPath(new URL('../fixtures/full/', import.meta.url))
const source = {
  sql: 'chia-lin-wp/backups/2026-12-28-before-home-scf.sql.gz',
  en: 'chia-lin-wp/backups/db-content-2026-10/drugs-en.json',
  catalog: 'web-designs/designs/chia-lin/assets/catalog/records.js',
  details: 'web-designs/designs/chia-lin/assets/catalog/details.js',
  labels: 'chia-lin-wp/chia-lin/languages/en_US.po'
}
const mediaRoot = 'Local Sites/chia-lin-new/app/public/wp-content/uploads'
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const text = (value) => (value ?? '').trim()
const json = (value) => JSON.stringify(value, null, 2) + '\n'
const metadata = ['ingredient', 'specification', 'nhi_code', 'indication', 'dosage', 'notes']
const aliases = { 4: 'nervous', 6: 'antidepressants', 19: 'digestive', 20: 'antacids', 45: 'otc' }

// This mysqldump has a single VALUES list per line. Tokenize strings first so
// commas, parentheses, quotes and line breaks in the actual copy are preserved.
function* rows(raw) {
  const escapes = { n: '\n', r: '\r', t: '\t', 0: '\0', Z: '\x1a', b: '\b' }
  const inserts = /^INSERT INTO \x60wp_(posts|postmeta|terms|term_taxonomy|term_relationships)\x60 VALUES (.+);$/gm
  for (const [, table, input] of raw.matchAll(inserts)) {
    let pos = 0
    while (pos < input.length) {
      assert.equal(input[pos++], '(')
      const row = []
      do {
        if (input[pos] === "'") {
          const start = ++pos
          while (input[pos] !== "'") {
            if (input[pos] === '\\') pos++
            if (++pos >= input.length) throw Error('Truncated SQL string in ' + table)
          }
          row.push(input.slice(start, pos++).replace(/\\(.)/gs, (_, c) => escapes[c] ?? c))
        } else {
          const start = pos
          while (pos < input.length && ![',', ')'].includes(input[pos])) pos++
          const value = input.slice(start, pos)
          assert.match(value, /^(?:NULL|-?\d+)$/)
          row.push(value === 'NULL' ? null : Number(value))
        }
      } while (input[pos++] === ',')
      assert.equal(input[pos - 1], ')')
      if (pos < input.length) assert.equal(input[pos++], ',')
      yield [table, row]
    }
  }
}

function catalogue(sql) {
  const posts = [],
    fields = new Map(),
    terms = new Map(),
    tax = new Map(),
    links = new Map()
  const keys = new Set([...metadata, 'product_id', '_thumbnail_id', 'extra_images', '_wp_attached_file'])
  for (const [table, row] of rows(gunzipSync(sql).toString('utf8'))) {
    const [a, b, c, d, e] = row
    if (table === 'posts' && row[20] === 'drug' && row[7] === 'publish') {
      assert.equal(row[6], '') // no excerpt to merge
      posts.push({ id: a, title: row[5], slug: decodeURIComponent(row[11]), description: e })
    }
    if (table === 'postmeta' && keys.has(c)) {
      if (!fields.has(b)) fields.set(b, {})
      assert.ok(!Object.hasOwn(fields.get(b), c), 'Duplicate field on ' + b + ': ' + c)
      fields.get(b)[c] = d
    }
    if (table === 'terms') terms.set(a, { id: a, name: b, slug: c })
    if (table === 'term_taxonomy') tax.set(a, { id: b, kind: c, description: d, parent: e })
    if (table === 'term_relationships') {
      if (!links.has(a)) links.set(a, [])
      links.get(a).push(b)
    }
  }
  const categories = new Map()
  for (const t of tax.values()) {
    if (t.kind === 'drug_category') categories.set(t.id, { ...terms.get(t.id), parent: t.parent })
  }
  const pairs = new Map()
  for (const { kind, description } of tax.values()) {
    if (kind !== 'term_translations') continue
    const ids = Object.fromEntries(
      [...description.matchAll(/s:2:"(zh|en)";i:(\d+);/g)].map(([, k, v]) => [k, Number(v)])
    )
    if (!categories.has(ids.zh)) continue
    const zh = categories.get(ids.zh),
      en = categories.get(ids.en)
    assert.ok(en && !pairs.has(zh.id))
    pairs.set(zh.id, { zh, en, slug: aliases[zh.id] ?? en.slug })
  }
  assert.equal(pairs.size, 43)
  assert.equal(categories.size, pairs.size * 2)
  const byLang = { zh: new Map(), en: new Map() }
  for (const post of posts) {
    const assigned = links.get(post.id).map((k) => tax.get(k))
    const select = (kind) => {
      const selected = assigned.filter((t) => t.kind === kind)
      assert.equal(selected.length, 1, kind + ' on ' + post.id)
      return selected[0].id
    }
    const lang = terms.get(select('language')).slug
    const code = text(fields.get(post.id)?.product_id)
    assert.match(code, /^\d+$/)
    assert.ok(!byLang[lang].has(code), 'Duplicate ' + lang + ' product_id ' + code)
    byLang[lang].set(code, {
      ...post,
      ...fields.get(post.id),
      category: select('drug_category'),
      group: select('post_translations')
    })
  }
  for (const lang of Object.values(byLang)) assert.equal(lang.size, 175)
  return { ...byLang, fields, pairs }
}

function attachments(post) {
  const extra = post.extra_images || 'a:0:{}'
  assert.match(extra, /^a:\d+:\{(?:i:\d+;i:\d+;)*\}$/)
  const values = [...extra.matchAll(/i:(\d+);i:(\d+);/g)].map(([, i, id], index) => {
    assert.equal(Number(i), index)
    return Number(id)
  })
  assert.equal(values.length, Number(extra.split(':')[1]))
  return [...new Set([Number(post._thumbnail_id), ...values])]
}

// No dosage form or capacity inferred. A complex description remains text only.
export function packages(value) {
  if (!value) return { packs: [], reason: 'missing' }
  const packs = []
  for (const part of value.split(/\s*[；/]\s*/)) {
    const match = /^(\d+)([TPCg]|ml)\s*\([^()]+\)$/.exec(part)
    if (!match) return { packs: [], reason: 'source-text-only' }
    packs.push({ amount: Number(match[1]), unit: match[2] })
  }
  return { packs }
}

function languageFields(lang, post) {
  const title = text(post.title).replace(/\s+/gu, ' ')
  const ingredient = text(post.ingredient)
  const data = {
    title,
    description: text(post.description),
    ingredient,
    specification: text(post.specification),
    indication: text(post.indication),
    dosage: text(post.dosage),
    notes: text(post.notes),
    alt: title + (lang === 'zh' ? ' 圖片 1' : ' image 1'),
    seo_title: title,
    seo_description: ingredient ? (lang === 'zh' ? '主成分：' : 'Active ingredients: ') + ingredient : ''
  }
  assert.ok(title)
  return Object.fromEntries(Object.entries(data).map(([k, v]) => [k + '_' + lang, v]))
}

function sharedNhi(code, rawZh, rawEn) {
  if (rawZh === rawEn) return rawZh
  if (rawZh === '無' && rawEn === 'None') return ''
  if (code === '89' && rawZh === 'AC58828338 /  無' && rawEn === 'AC58828338 / None') return 'AC58828338'
  throw Error('Unmapped NHI difference ' + code)
}

export function extract175({ check = false } = {}) {
  const input = Object.fromEntries(Object.entries(source).map(([key, path]) => [key, readFileSync(join(root, path))]))
  const { zh, en, fields, pairs } = catalogue(input.sql)
  const prior = new Map(JSON.parse(input.en.toString()).map((p) => [p.id, p]))
  assert.equal(prior.size, 175)
  for (const label of ['Active ingredients', '%1$s image %2$d'])
    assert.ok(input.labels.toString().includes('msgstr "' + label + '"'))
  const snapshot = (data) => JSON.parse(data.toString().slice(data.indexOf('{'), data.lastIndexOf('}') + 1))
  const records = snapshot(input.catalog),
    details = snapshot(input.details)
  assert.deepEqual(new Set(Object.keys(records)), new Set(Object.keys(details)))
  assert.equal(Object.keys(records).length, 175)
  const categories = [],
    products = [],
    original = [],
    files = new Map()
  const byTerm = new Map(),
    differences = [],
    overrideNhi = [],
    textOnlyPacks = []
  const addCategory = (id) => {
    if (byTerm.has(id)) return byTerm.get(id)
    const pair = pairs.get(id)
    const parent = pair.zh.parent ? [addCategory(pair.zh.parent)] : []
    assert.equal(pair.en.parent, pairs.get(pair.zh.parent)?.en.id ?? 0)
    const data = {
      title_zh: pair.zh.name,
      title_en: pair.en.name.replaceAll('&amp;', '&'),
      rank: categories.length + 1
    }
    assert.match(pair.slug, /^[a-z0-9-]+$/)
    categories.push({ slug: pair.slug, data, references: { parent } })
    byTerm.set(id, pair.slug)
    return pair.slug
  }
  for (const [path, [filename, rootName, specification, subName]] of Object.entries(records)) {
    const detail = details[path]
    const code = detail.product_id
    const a = zh.get(code),
      b = en.get(code)
    assert.ok(a && b, 'Missing translation of ' + code)
    assert.equal(a.group, b.group)
    assert.equal(path, 'drug/' + a.slug + '/')
    const cat = pairs.get(a.category)
    assert.equal(cat.en.id, b.category)
    const names = [cat.zh.parent, cat.zh.id].filter(Boolean)
    assert.deepEqual(
      names.map((id) => pairs.get(id).zh.name),
      [rootName, subName].filter(Boolean)
    )
    const old = prior.get(a.id)
    for (const field of ['title', ...metadata]) assert.equal(text(b[field]), text(old[field]), code + ' EN ' + field)
    for (const field of metadata) {
      const value = text(field === 'specification' ? specification : detail[field])
      if (value !== text(a[field])) differences.push({ code, field, snapshot: value, sql: text(a[field]) })
    }
    const ids = attachments(a)
    assert.deepEqual(ids, attachments(b), code + ' image order')
    const images = ids.map((attachmentId, index) => {
      const filePath = fields.get(attachmentId)._wp_attached_file
      assert.match(filePath, /^\d{4}\/\d{2}\/[\w.-]+\.(jpg|png|webp)$/)
      const file = code + '-' + (index + 1) + '.' + filePath.split('.').at(-1)
      const bytes = readFileSync(join(homedir(), mediaRoot, filePath))
      if (index === 0) {
        assert.match(filename, /^\d+\.(jpg|png|webp)$/)
        const local = readFileSync(new URL(filename, new URL('../../' + source.catalog, import.meta.url)))
        assert.ok(local.equals(bytes), 'Snapshot photo ' + code)
      }
      files.set(file, bytes)
      return { attachmentId, file, original: filePath, bytes: bytes.length, sha256: digest(bytes) }
    })
    const rawZh = text(a.nhi_code),
      rawEn = text(b.nhi_code),
      nhi = sharedNhi(code, rawZh, rawEn)
    if (rawZh !== rawEn) overrideNhi.push({ code, zh: rawZh, en: rawEn, shared: nhi })
    const { packs, reason } = packages(text(a.specification))
    if (reason) textOnlyPacks.push({ code, reason })
    const data = {
      code,
      nhi,
      rank: products.length + 1,
      photo: images[0].file,
      gallery: images.map((img) => ({ photo: img.file })),
      packs,
      ...languageFields('zh', a),
      english_enabled: true,
      ...languageFields('en', b)
    }
    products.push({
      slug: 'product-' + code,
      data,
      references: { categories: names.map(addCategory), related: [] }
    })
    original.push({
      code,
      zhPostId: a.id,
      enPostId: b.id,
      zhSlug: a.slug,
      enSlug: b.slug,
      zhTerm: a.category,
      enTerm: b.category,
      rawTitle: { zh: a.title, en: b.title },
      rawNhi: { zh: rawZh, en: rawEn },
      images
    })
  }
  assert.equal(new Set(products.map((p) => p.data.code)).size, 175)
  assert.equal(new Set(categories.map((c) => c.slug)).size, 43)
  const images = original.flatMap((row) => row.images)
  const unique = new Map(images.map((i) => [i.sha256, i]))
  const empty = Object.fromEntries(
    Object.keys(products[0].data).flatMap((key) => {
      const missing = products.filter((row) => row.data[key] === '').map((row) => row.data.code)
      return missing.length ? [[key, { count: missing.length, codes: missing }]] : []
    })
  )
  const summary = {
    products: products.length,
    translated: en.size,
    categories: categories.length,
    rootCategories: categories.filter((c) => !c.references.parent.length).length,
    multipleCategories: products.filter((p) => p.references.categories.length > 1).length,
    structuredPacks: products.length - textOnlyPacks.length,
    packRows: products.reduce((n, p) => n + p.data.packs.length, 0),
    images: files.size,
    uniqueImages: unique.size,
    multipleImages: products.filter((p) => p.data.gallery.length > 1).length,
    sourceBytes: images.reduce((n, i) => n + i.bytes, 0),
    uniqueBytes: [...unique.values()].reduce((n, i) => n + i.bytes, 0),
    noNhi: empty.nhi.count,
    explicitNone: overrideNhi.filter((row) => !row.shared).length,
    staticDifferences: differences.length
  }
  assert.equal(summary.images, 212)
  assert.equal(summary.uniqueImages, 211)
  const evidence = {
    demoOnly: true,
    review: '個案本機技術驗證，藥品中文與既有英譯均未經專業複核，不可用於正式發布或用藥。',
    source: { ...source, media: '~/' + mediaRoot },
    sha256: Object.fromEntries(Object.entries(input).map(([key, bytes]) => [key, digest(bytes)])),
    fixtureSha256: { products: digest(json(products)), categories: digest(json(categories)) },
    mapping: {
      selection:
        'SQL 已發布 drug 按語言分組，product_id 字串配對，另核對 Polylang 群組、分類、父層與全部附件順序。只保留公開型錄欄位。',
      order:
        '商品按 records.js 順序從 1 起算，分類按首次出現，上層在前。商品網址 product-品號。分類取英文原 slug，五個沿用 1B 的 slug 另列。',
      category:
        '兩語名稱取 WordPress term，還原 &amp; 顯示。出現子類時明確指派主、子兩類。無原始關聯商品欄，related 留空。',
      fields:
        '品名合併連續空白，說明取 post_content。ingredient、specification、indication、dosage、notes 保留同語 SQL 值。空值留白，無中文補英文。英文版僅在 175 筆原文與英文 JSON 核對後作本機顯示。',
      nhi: 'nhi_code 共用欄保留原碼。無與 None 留空。品號 89 含一組有碼及無碼規格，共用欄只能保留原碼，不可推論適用所有規格。169 仍保留兩語相同的 6g- 前綴。逐件原文及差異另列。',
      packs:
        '只拆整欄均為單純數字、T/P/C/g/ml 及單一括號說明的原文規格，不換算單位、劑型或容量。複合條件、中文單位或缺漏僅存兩語原文，見 textOnlyPacks。',
      images:
        '主圖 _thumbnail_id 在前，依序補 extra_images，排除同筆重複 ID。取 _wp_attached_file 原檔，逐一比對靜態主圖，92、193 內容相同，共用 CMS 媒體。',
      display: '沿用 1B 以各語品名產生替代文字和 SEO 標題。摘要取同語主成分加原站標籤，無主成分留空。',
      crossCheck:
        '175 件中文靜態稿各比較 6 個文字欄、分類與主圖，差異採 SQL。英文逐件對原 JSON 的品名及 6 個欄位，缺少值按空字串比較。'
    },
    summary,
    empty,
    overrideNhi,
    textOnlyPacks,
    differences,
    categories: categories.map(({ slug }) => {
      const { zh, en } = [...pairs.values()].find((p) => p.slug === slug)
      return { slug, zhTerm: zh.id, enTerm: en.id, originalSlug: en.slug, alias: aliases[zh.id] ?? null }
    }),
    products: original
  }
  const write = (path, bytes) => {
    if (existsSync(path) && readFileSync(path).equals(Buffer.from(bytes))) return
    assert.ok(!check, 'Drift: ' + path)
    writeFileSync(path, bytes)
  }
  if (!check) mkdirSync(join(output, 'images'), { recursive: true })
  for (const [filename, bytes] of files) write(join(output, 'images', filename), bytes)
  write(join(output, 'categories.json'), json(categories))
  write(join(output, 'products.json'), json(products))
  write(new URL('../evidence/source175.json', import.meta.url), json(evidence))
  return summary
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  assert.ok(!args.length || (args.length === 1 && args[0] === '--check'), 'Expected [--check]')
  console.log(args.length ? '離線核對' : '離線擷取', extract175({ check: !!args.length }))
}
