// Real local management API, fresh data and a dedicated server on every run.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { base } from './local.mjs'
import { lab, startDev } from './runtime.mjs'

const project = lab('policy')
const report = { run: project.id, started: new Date(), actions: [], states: [], pages: [], complete: false }
const { api, origin, server, ids } = await startDev(project, 4621)
report.origin = origin
const category = '/content/product_categories'
const read = async entry => (await api(entry.path)).item
const inTrash = async entry => (await api(entry.type + '/trash?limit=100')).items.some(row => row.id === entry.id)
async function action(name, path, method, body, expected = 200, code) {
  const result = { name, path, method, expected, expectedCode: code }
  report.actions.push(result)
  let data
  try {
    data = await api(path, method, body)
  } catch (error) {
    result.code = error.message.match(/"code":"([A-Z_]+)"/)?.[1]
    if (!error.status) throw error
  }
  result.status = api.trace.at(-1).status
  assert.equal(result.status, expected, name + ' HTTP ' + result.status + ' ' + (result.code ?? ''))
  assert.equal(result.code, code, name)
  return data
}
async function create(type, slug, select = []) {
  const data = { title_zh: '測試-' + slug, title_en: 'Test-' + slug }
  if (type === base) Object.assign(data, { code: slug, english_enabled: true })
  const field = type === category ? 'parent' : 'categories'
  const references = { [field]: select.map(row => row.id) }
  const { item } = await action('create ' + slug, type, 'POST', { slug, data, references, locale: 'zh-TW' }, 201)
  assert.equal(item.slug, slug)
  assert.ok(item.translationGroup)
  return { type, slug, field, id: item.id, group: item.translationGroup, path: type + '/' + item.id }
}
async function change(entry, op, next = []) {
  const { _rev } = await api(entry.path)
  assert.ok(_rev)
  if (op === 'save') {
    return action('stage ' + entry.slug, entry.path, 'PUT',
      { _rev, references: { [entry.field]: next.map(row => row.id) } })
  }
  return action(op + ' ' + entry.slug, entry.path + '/' + op, 'POST', { _rev })
}
async function check(label, entry, selected, live) {
  const item = await read(entry)
  const editIds = item.references?.[entry.field]?.children.map(row => row.id) ?? []
  const row = { label, entry: entry.slug, status: item.status, editIds, expectedIds: selected.map(x => x.id) }
  report.states.push(row)
  assert.deepEqual(editIds, row.expectedIds, label)
  if (live) {
    assert.equal(item.status, 'published')
    const pair = await api(entry.path + '/compare')
    row.live = pair.live?._references?.[entry.field] ?? []
    row.expectedLive = live.map(x => x.group)
    assert.deepEqual(row.live, row.expectedLive, label)
  } else assert.equal(item.status, 'draft')
  return item
}
async function page(entry, expected, included, excluded) {
  for (const language of ['', '/en']) {
    const path = language + (entry.type === base ? '/products/' : '/categories/') + entry.slug + '/'
    const response = await fetch(origin + path, { redirect: 'error' })
    const html = await response.text()
    const categoryURL = cat => language + '/categories/' + cat.slug + '/'
    const has = cat => html.includes('href="' + categoryURL(cat) + '"')
    const row = { path, status: response.status, expected, included: included?.slug, excluded: excluded?.slug,
      correct: (!included || has(included)) && (!excluded || !has(excluded)) }
    report.pages.push(row)
    assert.equal(row.status, expected, path)
    assert.ok(row.correct, path)
  }
}
async function blocked(label, entry, suffix = '', bySlug = false) {
  const before = await read(entry)
  await action(label, (bySlug ? entry.type + '/' + entry.slug : entry.path) + suffix, 'DELETE',
    undefined, 409, 'CATEGORY_IN_USE')
  assert.equal(await inTrash(entry), false)
  assert.deepEqual(await read(entry), before, label)
}
async function trash(entry) {
  await action('trash ' + entry.slug, entry.path, 'DELETE')
  assert.ok(await inTrash(entry))
}
async function restore(entry) {
  await action('restore ' + entry.slug, entry.path + '/restore', 'POST', {})
  assert.equal(await inTrash(entry), false)
  assert.equal((await read(entry)).status, 'draft')
}
async function purge(entry) {
  assert.ok(await inTrash(entry))
  await action('purge ' + entry.slug, entry.path + '/permanent', 'DELETE')
  assert.equal(await inTrash(entry), false)
  assert.equal(await api(entry.path).then(() => 200, e => e.status), 404)
}
try {
  assert.equal(origin, 'http://localhost:4621')
  assert.equal((await api('/auth/me')).role, 50)
  const parent = await create(category, 'policy-parent')
  const other = await create(category, 'policy-other')
  await change(parent, 'publish')
  await change(other, 'publish')
  const child = await create(category, 'policy-child', [parent])
  await blocked('new child holds parent', parent)
  await change(child, 'publish')
  await change(child, 'save', [other])
  await blocked('child draft holds new parent', other)
  await blocked('child live version holds original parent', parent)
  await change(child, 'discard-draft')
  await check('child discard', child, [parent], [parent])

  const product = await create(base, 'policy-product', [child])
  await blocked('new draft holds category', child)
  await change(product, 'publish')
  const old = await check('initial live', product, [child], [child])
  const history = '/revisions/' + old.liveRevisionId + '/restore'
  await blocked('published product by category slug', child, '', true)
  await blocked('direct permanent delete in use', child, '/permanent')
  await check('intact after both attempts', product, [child], [child])
  await page(product, 200, child, other)
  await change(product, 'save', [other])
  await blocked('published assignment retained during edit', child)
  await blocked('pending assignment preserved', other)
  await check('pending reassignment', product, [other], [child])
  await page(product, 200, child, other)
  await trash(product)
  await blocked('trashed product retains previous selection', child)
  await blocked('trashed product retains pending selection', other)
  await restore(product)
  await check('restore product to draft', product, [other])
  await page(product, 404)
  await change(product, 'publish')
  await check('reassigned', product, [other], [other])
  await page(product, 200, other, child)

  await trash(child)
  await page(child, 404)
  await blocked('trashed child retains parent', parent)
  await action('native API refuses trashed assignment', product.path, 'PUT',
    { _rev: (await api(product.path))._rev, references: { categories: [child.id] } }, 404, 'NOT_FOUND')
  await action('reject old revision while category trashed', history, 'POST', {}, 409, 'CATEGORY_UNAVAILABLE')
  await check('trash did not alter product', product, [other], [other])
  await restore(child)
  await check('restore category to draft', child, [parent])
  await page(child, 404)
  await change(child, 'publish')
  await check('category republished with parent', child, [parent], [parent])
  await page(child, 200, parent)
  await action('old revision allowed after recovery', history, 'POST', {})
  await check('old revision staged', product, [child], [other])
  await blocked('restored draft holds category', child)
  await change(product, 'discard-draft')
  await trash(child)
  await purge(child)
  await page(child, 404)
  await action('native API refuses purged assignment', product.path, 'PUT',
    { _rev: (await api(product.path))._rev, references: { categories: [child.id] } }, 404, 'NOT_FOUND')
  await action('reject old revision after purge', history, 'POST', {}, 409, 'CATEGORY_UNAVAILABLE')
  await check('purge did not alter product', product, [other], [other])
  await page(product, 200, other, child)
  await change(product, 'unpublish')
  await blocked('withdrawn product retains category', other)
  await check('withdrawn product intact', product, [other])
  for (const entry of [product, other, parent]) {
    await trash(entry)
    await purge(entry)
  }
  for (const [type, originals] of [[base, ids.products], [category, ids.categories]]) {
    const list = (await api(type + '?limit=100&locale=zh-TW')).items
    assert.deepEqual(list.map(row => row.id).sort(), Object.values(originals).sort())
    assert.ok(list.every(row => row.status === 'published' && !row.draftRevisionId))
    assert.equal((await api(type + '/trash?limit=100')).items.length, 0)
  }
  report.complete = true
} finally {
  try { await api('/auth/logout', 'POST', {}) } finally { await server.close() }
  report.finished = new Date()
  report.server = server.flags()
  report.requests = api.trace.length
  writeFileSync(new URL('../evidence/policy.json', import.meta.url), JSON.stringify(report, null, 2) + '\n')
  console.log({ run: project.id, complete: report.complete, actions: report.actions.length,
    states: report.states.length, pages: report.pages.length, requests: report.requests, server: report.server })
}
