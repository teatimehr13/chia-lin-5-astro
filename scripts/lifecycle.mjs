// Run alone on the initialized 2A development site. No direct database access.
// Mutate only the records created in this process. Preview URLs stay in memory.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual as same } from 'node:util'
import { parse } from 'parse5'
import { base, session } from './local.mjs'
const origin='http://localhost:4622'

assert.equal(origin, 'http://localhost:4622')
assert.equal(base, '/content/products')
const groups = '/content/product_categories'
const file = new URL('../evidence/lifecycle.json', import.meta.url)
const now = () => new Date().toISOString()
const prefix = 'b-' + randomUUID().slice(0, 8)
const tag = prefix.toUpperCase()
const languages = ['zh', 'en']
const owned = new Map(), originals = new Map(), labels = new Map(), photos = new Map()
const report = {
  started: now(), run: prefix, origin, complete: false, created: {}, source: {},
  scope: {
    editor: 'GET by ID immediately before mutation (_rev) and after. IDs and translation groups decoded to slugs.',
    published: 'CMS GET by status=published + exact ID. /compare for live and staged Reference selections.',
    public: 'Fresh unauthenticated GETs in both languages. Product links matched by slug, cards by data-code and slug. Category header excludes product cards.',
    preview: 'CMS-issued product preview with pathPattern for English. No cookies sent. Independent category preview is outside this run.',
    history: 'Restore a published revision as a draft, verify public state, then republish. A rollback is an observation, not a separate language approval.',
    time: 'UTC. Attempts refer to complete or interrupted runs, not individual requests.'
  },
  writes: [], stages: {}, history: {}, observations: {}, checks: {}, differences: {}, cleanup: [], previous: []
}
if (existsSync(file)) {
  const old = JSON.parse(readFileSync(file, 'utf8'))
  report.previous = [...(old.previous ?? []), {
    run: old.run, started: old.started, finished: old.finished, complete: old.complete,
    error: old.error, findings: old.findings, cleanup: old.cleanup, differences: old.differences,
    requests: old.requests, stages: Object.keys(old.stages).length, checks: Object.keys(old.checks).length,
    recovery: old.recovery, observations: old.observations, sourceErrors: old.sourceErrors
  }]
}
const save = () => writeFileSync(file, JSON.stringify(report, null, 2) + '\n')
const check = (key, value, expected) => {
  assert.ok(!Object.hasOwn(report.checks, key), 'Duplicate check')
  report.checks[key] = same(value, expected)
  if (!report.checks[key]) report.differences[key] = { value, expected }
}
const diff = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => !same(a[k], b[k]))
const picked = (row, fields) => Object.fromEntries(fields.map(key => [key, row[key] ?? null]))
let api, root, child, product, peer, operation = 'initialization'
const errorInfo = error => ({
  operation, type: error.name, status: error.status, code: error.code ?? error.cause?.code,
  line: error.stack?.match(/lifecycle\.mjs:(\d+)/)?.[1],
  lastRequest: api?.trace.at(-1)
})
const decode = values => (values ?? []).map(x => labels.get(x) ?? x)
const refFields = entry => entry.type === base ? ['categories', 'related'] : ['parent']
const refs = (entry, selected) => Object.fromEntries(refFields(entry).map(k => [k, decode(selected?.[k])]))
const editorRefs = (entry, item) => refs(entry, Object.fromEntries(refFields(entry)
  .map(k => [k, item.references?.[k]?.children?.map(row => row.id) ?? []])))

function values(entry, data) {
  if (!data) return null
  const basic = picked(data, ['title_zh', 'title_en', 'rank'])
  if (entry.type === groups) return basic
  return {
    ...basic, ...picked(data, ['code', 'nhi', 'seo_title_zh', 'seo_description_zh', 'seo_title_en', 'seo_description_en']),
    english_enabled: typeof data.english_enabled === 'number' ? data.english_enabled === 1 : data.english_enabled ?? null,
    photo: data.photo?.id ?? null, gallery: (data.gallery ?? []).map(v => v.photo.id), packs: data.packs ?? []
  }
}
function expected(entry, version) {
  return version ? { ...values(entry, version.data), ...refs(entry, version.references) } : null
}
function verify(entry, row) {
  assert.ok(owned.get(entry.id) === entry && entry.slug.startsWith(prefix + '-'))
  assert.ok([base, groups].includes(entry.type) && /^[0-9A-Z]{26}$/.test(entry.id))
  assert.ok(row && row.id === entry.id && row.slug === entry.slug && row.locale === 'zh-TW')
  assert.equal(row.translationGroup, entry.group)
}
async function read(entry) {
  const doc = await api(entry.address)
  verify(entry, doc.item)
  return doc
}
async function readBack(entry, action) {
  const { item } = await read(entry)
  const actual = { ...values(entry, item.data), ...editorRefs(entry, item) }
  const key = 'write' + report.writes.length + '.' + entry.name + '.' + action
  check(key, actual, expected(entry, entry.edit))
  const row = { time: now(), key, status: item.status, live: item.liveRevisionId, draft: item.draftRevisionId, actual }
  report.writes.push(row)
  if (action === 'publish') {
    check(key + '.published', item.status === 'published' && !!item.liveRevisionId && !item.draftRevisionId, true)
    entry.revision = item.liveRevisionId
  }
  if (action === 'unpublish') check(key + '.withdrawn', item.status !== 'published', true)
  if (action === 'discard-draft') check(key + '.cleared', !!item.draftRevisionId, false)
  return row
}
async function create(name, type, data, references) {
  operation = 'create.' + name
  const slug = prefix + '-' + name
  const { item } = await api(type, 'POST', { slug, locale: 'zh-TW', data, references })
  assert.ok(item.slug === slug && !owned.has(item.id) && !labels.has(item.id))
  const record = report.created[name] = { name, type, slug, id: item.id, group: item.translationGroup }
  const entry = { ...record, address: type + '/' + item.id, edit: { data, references }, live: null }
  owned.set(item.id, entry)
  labels.set(item.id, slug)
  labels.set(item.translationGroup, slug)
  save()
  await readBack(entry, 'create')
  return entry
}
async function change(entry, action, data, references) {
  operation = entry.name + '.' + action
  const { _rev } = await read(entry)
  assert.ok(_rev)
  if (action === 'save') {
    await api(entry.address, 'PUT', { _rev, data, references })
    entry.edit = { data: { ...entry.edit.data, ...data }, references: { ...entry.edit.references, ...references } }
  } else {
    assert.ok(['publish', 'unpublish', 'discard-draft'].includes(action))
    await api(entry.address + '/' + action, 'POST', { _rev })
    if (action === 'discard-draft') entry.edit = entry.live
    else entry.live = action === 'publish' ? entry.edit : null
  }
  return readBack(entry, action)
}
async function cms(entry, name) {
  const { item } = await read(entry)
  const live = (await api(entry.type + '?status=published&locale=zh-TW&limit=100')).items.find(row => row.id === entry.id)
  const pair = await api(entry.address + '/compare')
  const edit = { ...values(entry, item.data), ...editorRefs(entry, item) }
  const published = live ? { ...values(entry, live.data), ...refs(entry, pair.live?._references) } : null
  const draft = pair.draft ? { ...values(entry, pair.draft), ...refs(entry, pair.draft._references) } : null
  check(name + '.cmsPublished', published, expected(entry, entry.live))
  check(name + '.cmsEdit', edit, expected(entry, entry.edit))
  if (entry.live && entry.edit !== entry.live) check(name + '.cmsDraft', draft, expected(entry, entry.edit))
  return { status: item.status, liveId: item.liveRevisionId, draftId: item.draftRevisionId, edit, published, draft }
}
async function restore(entry, snapshot) {
  operation = 'restore.' + entry.name
  await read(entry)
  const rows = (await api(entry.address + '/revisions?limit=50')).items
  const old = rows.find(row => row.id === snapshot.id)
  assert.ok(old && old.collection === entry.type.slice('/content/'.length) && old.entryId === entry.id)
  assert.match(old.id, /^[0-9A-Z]{26}$/)
  const details = report.history[entry.name] = {
    id: old.id, entryId: old.entryId, count: rows.length,
    revision: { ...values(entry, old.data), ...refs(entry, old.data._references) },
    before: expected(entry, entry.live)
  }
  check(entry.name + '.historyRetrieved', details.revision, expected(entry, snapshot.version))
  await api('/revisions/' + old.id + '/restore', 'POST', {})
  entry.edit = snapshot.version
  details.restored = (await readBack(entry, 'restore')).actual
  return details
}
const trash = async entry => (await api(entry.type + '/trash?limit=100')).items.find(row => row.id === entry.id)
async function remove(entry) {
  await read(entry)
  await api(entry.address, 'DELETE')
  const status = api.trace.at(-1).status
  verify(entry, await trash(entry))
  entry.live = null
  return status
}
async function clean(entry) {
  operation = 'cleanup.' + entry.name
  const result = { slug: entry.slug, id: entry.id }
  report.cleanup.push(result)
  try {
    if (!(await trash(entry))) await remove(entry)
    verify(entry, await trash(entry))
    await api(entry.address + '/permanent', 'DELETE')
    result.read = await api(entry.address).then(() => 200, e => e.status)
    result.removed = result.read === 404 && !(await trash(entry))
  } catch (e) {
    result.error = errorInfo(e)
  }
}

// Extract only the target card and direct category links. Parent headings and
// cards on a related product must not be mistaken for the tested product.
const attr = (node, name) => node?.attrs?.find(a => a.name === name)?.value ?? ''
const text = node => node?.value ?? (node?.childNodes ?? []).map(text).join('').trim()
function all(node, selector) {
  if (!node) return []
  const match = selector[0] === '.' ? attr(node, 'class').split(/\s/).includes(selector.slice(1)) : node.tagName === selector
  return [...(match ? [node] : []), ...(node.childNodes ?? []).flatMap(n => all(n, selector))]
}
const first = (node, selector) => all(node, selector)[0]
const pathOnly = url => url ? new URL(url, origin).pathname : ''
const href = node => pathOnly(attr(node, 'href'))
const path = (lang, entry) => (lang === 'en' ? '/en' : '') + (entry.type === base ? '/products/' : '/categories/') + entry.slug + '/'
const categories = node => all(first(node, '.category'), 'a').map(a => [href(a), text(a)])
const matchesTarget = (node, lang) => href(first(node, 'a')) === path(lang, product) || attr(node, 'data-code').startsWith(tag + '-70')
function cards(doc, lang, related = false) {
  const nodes = related ? all(first(doc, '.related'), 'div') : all(doc, 'li')
  return nodes.filter(node => matchesTarget(node, lang)).map(node => {
    const anchor = first(node, 'a')
    return { code: attr(node, 'data-code'), link: href(anchor), title: text(anchor), categories: categories(node) }
  })
}
const meta = (doc, name) => attr(all(doc, 'meta').find(el => attr(el, 'name') === name), 'content')
function detail(doc) {
  const article = first(doc, '.detail')
  if (!article) return null
  const field = name => text(first(all(article, 'div').find(el => attr(el, 'data-field') === name), 'dd'))
  const images = all(first(article, '.gallery'), 'img')
  return {
    title: text(first(article, 'h1')), code: attr(article, 'data-code'), nhi: field('nhi'), packs: field('packs'),
    seo: [text(first(doc, 'title')), meta(doc, 'description')],
    images: images.map(el => photos.get(pathOnly(attr(el, 'src'))) ?? 'unknown'), alt: attr(images[0], 'alt'),
    categories: categories(first(article, '.info')),
    related: all(first(article, '.related'), 'div').map(node => [attr(node, 'data-code'), href(first(node, 'a')), text(first(node, 'a'))]),
    alternate: href(all(doc, 'link').find(el => attr(el, 'hreflang') === 'en')),
    language: href(first(doc, '.language')), preview: !!first(first(doc, '.notice'), 'strong')
  }
}
const available = (version, lang) => !!version && (lang === 'zh' || !!(version.data.english_enabled && version.data.title_en))
function linksFor(version, lang) {
  return version.references.categories.map(id => owned.get(id)).filter(e => e.live && e.live.data['title_' + lang])
    .sort((a, b) => a.live.data.rank - b.live.data.rank)
    .map(e => [path(lang, e), e.live.data['title_' + lang]])
}
function expectedDetail(version, lang, preview) {
  if (!available(version, lang)) return null
  const d = version.data, title = d['title_' + lang]
  const alternate = !preview && available(version, 'en')
  return {
    title, code: d.code, nhi: d.nhi, packs: d.packs.map(p => [p.amount, p.unit, p.capacity].filter(Boolean).join(' ')).join(' / '),
    seo: [d['seo_title_' + lang], d['seo_description_' + lang]],
    images: [...new Set([d.photo, ...d.gallery.map(g => g.photo)].map(p => p.id))], alt: d['alt_' + lang],
    categories: linksFor(version, lang),
    related: version.references.related.map(id => {
      const row = originals.get(id)
      return [row.data.code, path(lang, { slug: row.slug, type: base }), row.data.code + ' · ' + row.data['title_' + lang]]
    }),
    alternate: alternate ? path('en', product) : '',
    language: alternate ? path(lang === 'en' ? 'zh' : 'en', product) : '', preview
  }
}

const counts = { anonymous: 0, signed: 0 }
async function get(url, signed = false) {
  const target = new URL(url, origin)
  assert.ok(target.origin === origin && !target.username && !target.password)
  const response = await fetch(target, { redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(30000) })
  const body = await response.text()
  counts[signed ? 'signed' : 'anonymous']++
  const html = response.headers.get('content-type')?.includes('text/html')
  return { status: response.status, private: response.headers.get('cache-control')?.includes('no-store'), body, doc: html ? parse(body) : null }
}
async function preview(lang) {
  const pattern = path(lang, product)
  const result = await api(product.address + '/preview-url', 'POST', { expiresIn: '2m', ...(lang === 'en' ? { pathPattern: pattern } : {}) })
  const url = new URL(result.url, origin)
  // EmDash removes the trailing slash from both forms of preview path.
  assert.ok(url.origin === origin && url.pathname.replace(/\/$/, '') === pattern.slice(0, -1) && !!url.search)
  const page = await get(url, true)
  return { status: page.status, noStore: page.private, noIndex: meta(page.doc, 'robots').includes('noindex'), content: detail(page.doc) }
}

const queryCode = tag + '-70'
async function publicState(name, lang, options) {
  const key = name + '.' + lang + '.'
  const prefix = lang === 'zh' ? '' : '/en'
  const content = expectedDetail(product.live, lang, false)
  const expectedCard = content ? { ...picked(content, ['code', 'title', 'categories']), link: path(lang, product) } : null
  const expectedCards = expectedCard ? [expectedCard] : []
  const result = {}
  const capture = (field, actual, target) => {
    check(key + field, actual, target)
    result[field] = actual
  }
  const list = await get(prefix + '/products/')
  const order = all(list.doc, 'li').map(el => attr(el, 'data-code')).filter(code => ['70', '230', '81'].includes(code) || code.startsWith(queryCode))
  const sorted = [...originals.values()].map(x => x.data)
  if (content) sorted.push(product.live.data)
  capture('list', { status: list.status, rows: cards(list.doc, lang), order }, {
    status: 200, rows: expectedCards, order: sorted.sort((a, b) => a.rank - b.rank).map(x => x.code)
  })
  const page = await get(path(lang, product))
  capture('detail', { status: page.status, content: detail(page.doc) }, { status: content ? 200 : 404, content })
  for (const group of [root, child]) {
    const groupPage = await get(path(lang, group))
    const label = group.live?.data['title_' + lang] || ''
    const show = content?.categories.some(([url]) => url === path(lang, group))
    const head = groupPage.doc && first(groupPage.doc, 'main')?.childNodes?.find(n => attr(n, 'class') === 'category')
    const parent = group.live?.references.parent?.[0] === root.id && root.live
    capture(group.name, {
      status: groupPage.status, title: groupPage.status === 200 ? text(first(groupPage.doc, 'h1')) : '',
      parent: categories(head), rows: cards(groupPage.doc, lang)
    }, {
      status: label ? 200 : 404, title: label,
      parent: parent ? [[path(lang, root), root.live.data['title_' + lang]]] : [], rows: show ? expectedCards : []
    })
  }
  const search = async q => get(prefix + '/search/?q=' + encodeURIComponent(q))
  const searchPage = await search(queryCode)
  capture('search', { status: searchPage.status, rows: cards(searchPage.doc, lang) }, { status: 200, rows: expectedCards })
  if (options.term) {
    const titlePage = await search(options.term)
    capture('searchTitle', { status: titlePage.status, query: options.term, rows: cards(titlePage.doc, lang) },
      { status: 200, query: options.term, rows: content?.title === options.term ? expectedCards : [] })
  }
  const related = await get(path(lang, peer))
  capture('relatedFromPeer', { status: related.status, rows: cards(related.doc, lang, true) }, {
    status: 200, rows: expectedCard ? [{ ...expectedCard, title: content.code + ' · ' + content.title }] : []
  })
  const index = await get(prefix + '/index.json')
  const rows = index.status === 200 ? JSON.parse(index.body).filter(row => row.slug === product.slug || row.code.startsWith(queryCode))
    .map(r => picked(r, ['slug', 'title', 'code', 'nhi', 'categories'])) : []
  capture('index', { status: index.status, rows }, {
    status: 200, rows: content ? [{ slug: product.slug, title: content.title, code: content.code, nhi: content.nhi,
      categories: content.categories.map(([url, title]) => ({ slug: url.split('/').at(-2), title })) }] : []
  })
  if (options.preview) {
    const draft = expectedDetail(product.edit, lang, true)
    capture('preview', await preview(lang), { status: draft ? 200 : 404, noStore: true, noIndex: true, content: draft })
  }
  return result
}
async function stage(name, options = {}) {
  operation = name
  const result = report.stages[name] = { started: now() }
  result.product = await cms(product, name + '.product')
  if (options.category) result.category = await cms(child, name + '.category')
  const site = await get('/sitemap.xml')
  const entries = [product, root, child]
  const urls = [...site.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => pathOnly(m[1]))
  const scoped = languages.flatMap(lang => entries.map(e => path(lang, e)))
  result.sitemap = { status: site.status, found: urls.filter(url => scoped.includes(url)).sort() }
  check(name + '.sitemap', result.sitemap, { status: 200, found: languages.flatMap(lang => entries
    .filter(e => e === product ? available(e.live, lang) : !!e.live?.data['title_' + lang])
    .map(e => path(lang, e))).sort() })
  for (const lang of languages) result[lang] = await publicState(name, lang, options)
  result.finished = now()
  save()
  console.log(name, 'differences', Object.keys(report.differences).filter(key => key.startsWith(name + '.')))
  return result
}

async function baseline() {
  const rows = (await api(base + '?status=published&locale=zh-TW&limit=100')).items
  const byCode = {}
  for (const code of ['70', '81', '230']) {
    const source = rows.find(x => x.slug === 'product-' + code)
    const { item } = await api(base + '/' + source.id)
    assert.equal(item.data.code, code)
    assert.ok(item.status === 'published' && !item.draftRevisionId && same(item.data, source.data))
    const { id, slug, translationGroup, liveRevisionId, references, data } = item
    originals.set(id, { id, slug, translationGroup, liveRevisionId, references, data })
    labels.set(id, slug)
    labels.set(translationGroup, slug)
    report.source[code] = { id, slug, translationGroup, liveRevisionId }
    byCode[code] = item
  }
  const media = (await api('/media?limit=100')).items
  report.media = {}
  for (const { photo } of byCode[70].data.gallery) {
    const file = media.find(x => x.id === photo.id && x.status === 'ready')
    assert.ok(file && /^70-\d+\.jpg$/.test(file.filename))
    photos.set(pathOnly(file.url), file.id)
    report.media[file.id] = file.filename
  }
  assert.equal(photos.size, 3)
  return byCode
}

async function rollback(entry, snapshot) {
  const history = await restore(entry, snapshot)
  const key = entry.name
  const draft = await stage(key + 'HistoryDraft', { category: entry === child, preview: entry === product })
  const current = draft[entry === product ? 'product' : 'category']
  history.liveAfterRestore = current.published
  history.effectiveDraft = current.draft
  check(key + '.restoreUnpublished', current.published, history.before)
  await change(entry, 'publish')
  const after = await stage(key + 'HistoryRepublished', { category: entry === child })
  history.republished = after[entry === product ? 'product' : 'category'].published
  history.changedByRepublication = diff(history.before, history.republished)
  history.revertedToRevision = history.changedByRepublication.filter(k => same(history.republished[k], history.revision[k]))
  history.differentFromRevision = diff(history.revision, history.republished)
  check(key + '.fullRevisionReturned', history.republished, history.revision)
}
async function run() {
  const samples = await baseline()
  const source = samples[70].data
  const zh = { ...Object.fromEntries(Object.entries(source).filter(([key]) => !key.endsWith('_en'))),
    title_zh: '中文測試 ' + tag + '-Z1', seo_title_zh: tag + '-ZSEO1', seo_description_zh: tag + '-ZDESC1',
    alt_zh: tag + '-ZALT', english_enabled: false, code: queryCode + '-A', rank: 15 }
  const en = { ...Object.fromEntries(Object.entries(source).filter(([key]) => key.endsWith('_en'))),
    title_en: 'TEST ' + tag + '-E1', seo_title_en: tag + '-ESEO1', seo_description_en: tag + '-EDESC1', alt_en: tag + '-EALT' }
  root = await create('root', groups, { title_zh: '主類測試 ' + tag, title_en: 'ROOT ' + tag, rank: 21 }, { parent: [] })
  await change(root, 'publish')
  child = await create('child', groups, { title_zh: '子類測試 ' + tag, title_en: 'CHILD ' + tag, rank: 22 }, { parent: [root.id] })
  product = await create('target', base, zh, { categories: [root.id, child.id], related: [samples[81].id] })
  peer = await create('peer', base, { code: tag + '-LINK', rank: 999, title_zh: '關聯測試 ' + tag,
    title_en: 'LINK ' + tag, english_enabled: true }, { categories: [root.id], related: [product.id] })
  await change(peer, 'publish')
  await stage('initialDraft', { category: true, preview: true })
  await change(child, 'publish')
  const categoryRevision = { id: child.revision, version: child.live }
  await change(product, 'publish')
  await stage('chineseOnly', { category: true })
  await change(product, 'save', en)
  await stage('unapprovedEnglish', { term: en.title_en, preview: true })
  await change(product, 'publish')
  await stage('englishDisabledPublished', { term: en.title_en })
  await change(product, 'save', { english_enabled: true })
  await stage('enableDraft', { term: en.title_en, preview: true })
  await change(product, 'discard-draft')
  await stage('enableDiscarded', { term: en.title_en })
  await change(product, 'save', { english_enabled: true })
  await change(product, 'publish')
  const productRevision = { id: product.revision, version: product.live }
  await stage('englishEnabled', { term: en.title_en })

  const zhTitle = '中文測試 ' + tag + '-Z2', enTitle = 'TEST ' + tag + '-E2'
  await change(product, 'save', { title_zh: zhTitle })
  await stage('chineseTitleDraft', { preview: true, term: zhTitle })
  await change(product, 'publish')
  await stage('chineseTitlePublished', { term: zhTitle })
  await change(product, 'save', { title_en: enTitle })
  await stage('englishTitleDraft', { preview: true, term: enTitle })
  await change(product, 'publish')
  await stage('englishTitlePublished', { term: enTitle })
  await change(product, 'save', { seo_title_zh: tag + '-ZSEO2', seo_description_zh: tag + '-ZDESC2' })
  await stage('chineseSeoDraft', { preview: true })
  await change(product, 'publish')
  await stage('chineseSeoPublished')
  const gallery = (...items) => items.map(i => source.gallery[i])
  const shared = {
    code: queryCode + '-B', rank: 300, nhi: samples[230].data.nhi, packs: samples[230].data.packs,
    photo: source.gallery[2].photo, gallery: gallery(2, 0, 1),
    seo_title_en: tag + '-ESEO2', seo_description_en: tag + '-EDESC2'
  }
  const selected = { categories: [root.id], related: [samples[230].id] }
  await change(product, 'save', shared, selected)
  await stage('sharedAndEnglishSeoDraft', { preview: true })
  await change(peer, 'save', { title_zh: '關聯測試二 ' + tag })
  await change(peer, 'publish')
  await stage('otherProductPublished')
  await change(product, 'discard-draft')
  await stage('sharedDiscarded')
  await change(product, 'save', shared, selected)
  await change(product, 'publish')
  await stage('sharedPublished')
  await change(product, 'save', { gallery: gallery(2, 1) })
  await stage('imageRemovedDraft', { preview: true })
  await change(product, 'publish')
  await stage('imageRemoved')
  await change(product, 'save', { gallery: gallery(2, 1, 0) })
  await change(product, 'publish')
  await stage('imageAdded')

  const pending = 'TEST ' + tag + '-EN-PENDING'
  await change(product, 'save', { title_en: pending })
  await change(product, 'save', { title_zh: '中文測試 ' + tag + '-Z3' })
  const before = await stage('combinedDraft', { preview: true, term: pending })
  await change(product, 'publish')
  const after = await stage('combinedPublished', { term: pending })
  report.observations.englishPromotedWithChinese = {
    previous: before.en.detail.content?.title, pending, published: after.en.detail.content?.title,
    simultaneous: after.en.detail.content?.title === pending && after.zh.detail.content?.title !== before.zh.detail.content?.title
  }
  await rollback(product, productRevision)
  const rename = { title_zh: '子類改名測試 ' + tag, title_en: 'RENAMED ' + tag, rank: 20 }
  await change(child, 'save', rename, { parent: [] })
  await stage('categoryRenameDraft', { category: true })
  await change(child, 'discard-draft')
  await stage('categoryDiscarded', { category: true })
  await change(child, 'save', rename, { parent: [] })
  await change(child, 'publish')
  await stage('categoryRenamed', { category: true })
  await rollback(child, categoryRevision)
  await change(child, 'unpublish')
  await stage('categoryOffline', { category: true })
  await change(child, 'publish')
  const linked = await stage('categoryOnline', { category: true })
  operation = 'removeInUse'
  const deletion = report.observations.categoryDelete = { prior: linked.product.published.categories }
  assert.ok(deletion.prior.includes(child.slug))
  try {
    deletion.status = await remove(child)
    deletion.inTrash = true
  } catch (e) {
    if (![400, 403, 409, 422].includes(e.status)) throw e
    deletion.status = e.status
    deletion.inTrash = !!(await trash(child))
  }
  check('cannotTrashLinkedCategory',deletion.status,409)
  const deleted = await stage('categoryDeleteInUse')
  deletion.stored = deleted.product.published.categories
  deletion.editor = deleted.product.edit.categories
  deletion.visible = languages.map(lang => deleted[lang].detail.content?.categories)
  await change(product, 'unpublish')
  await stage('productOffline')
  report.complete = true
}

try {
  api = await session({origin})
  await run()
} catch (e) {
  report.error = errorInfo(e)
  console.error(report.error)
  process.exitCode = 1
} finally {
  for (const entry of [...owned.values()].reverse()) await clean(entry)
  check('onlyOwnedRemoved', owned.size > 0 && report.cleanup.every(c => c.removed === true), true)
  for (const [id, source] of originals) {
    operation = 'verifySource.' + source.data.code
    try {
      const { item } = await api(base + '/' + id)
      const changed = diff(source, picked(item, Object.keys(source)))
      if (item.draftRevisionId || item.status !== 'published') changed.push('publicationState')
      report.source[source.data.code].changed = changed
      check(operation, changed, [])
    } catch (e) {
      report.sourceErrors ??= []
      report.sourceErrors.push(errorInfo(e))
    }
  }
  if (api) await api('/auth/logout', 'POST', {}).catch(e => { report.logoutError = e.status })
  report.finished = now()
  report.requests = { ...counts, api: api?.trace.length }
  report.findings = Object.keys(report.differences)
  if (!report.checks.onlyOwnedRemoved || report.error || report.sourceErrors?.length) process.exitCode = 1
  save()
  console.log({ run: prefix, complete: report.complete, requests: report.requests, checks: Object.keys(report.checks).length,
    differences: report.findings.length, removed: report.checks.onlyOwnedRemoved })
}
