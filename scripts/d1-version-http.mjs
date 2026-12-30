// Only disposable copies made by four-lab. No arbitrary origin, state or ID.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { startFour } from './four-lab.mjs'
import { astro } from './runtime.mjs'
import { session } from './local.mjs'
import { seedMenus } from './nav4b-seed.mjs'

const port = 4674
const origin = 'http://localhost:' + port
const report = { start: new Date(), port, complete: false, rows: [] }
const output = () => writeFileSync('evidence/4d/security-version-http-'+project.id+'.json', JSON.stringify(report, null, 2) + '\n')
const { project, ...instance } = await startFour('versions', port, { version: 'backup-4b/interactive' })
let { server, api } = instance
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const state = ({ item, _rev }) => ({
  version: item.version, rev: hash(_rev), draft: item.draftRevisionId, live: item.liveRevisionId,
  status: item.status, fields: hash([item.slug, item.data, item.references, item.liveData])
})
const attempt = async (path, method, body) => {
  try { await api(path, method, body); return [api.trace.at(-1).status] }
  catch (error) { return [error.status, error.message.match(/"code":"(\w+)"/)?.[1]] }
}
const pages = async (paths, token) => {
  const results = []
  for (const path of paths) {
    const r = await fetch(origin + path, { redirect: 'manual' })
    assert.equal(r.status, 200, path)
    const text = await r.text()
    results.push({ path, draftVisible: text.includes(token), size: text.length })
  }
  return results
}
const checks = [
  ['products', 'product-70', 'title_zh', ['/index.json', '/en/index.json']],
  ['product_categories', 'review-free-category', 'title_zh', ['/products/', '/en/products/']],
  ['news_categories', 'review-free-news', 'title_zh', ['/news/', '/en/latest-news/']],
  ['homepages', null, 'heading_zh', ['/', '/en/']],
  ['site_settings', 'global', 'address', ['/contact/', '/en/contact-us/']],
  ['site_pages', null, 'title_zh', ['/contact/', '/en/contact-us/']],
  ['news', 'article-2512', 'title_zh', ['/news/', '/en/latest-news/']]
]
const keep = new Map()
try {
  assert.equal(instance.origin, origin)
  report.copy = project.id
  await seedMenus(api)
  const untouched = state(await api('/content/news/article-2729'))
  for (const [collection, slug, field, paths] of checks) {
    const base = '/content/' + collection
    // Active categories have an additional usage veto on unpublishing.
    // Exercise revision conditions independently on unused local fixtures.
    if (collection.endsWith('_categories')) {
      const created = await api(base, 'POST', {
        slug, locale: 'zh-TW', data: { title_zh: slug, title_en: slug, rank: 1,
          ...(collection === 'product_categories' ? { parent: [] } : {}) }
      })
      await api(base + '/' + created.item.id + '/publish', 'POST', { _rev: created._rev })
    }
    const selected = slug ? (await api(base + '/' + slug)).item : (await api(base + '?limit=30')).items.find(x => x.status === 'published' && !x.draftRevisionId)
    const path = base + '/' + selected.id
    const get = () => api(path)
    const token = 'D1Review' + collection + '-'
    const put = (record, suffix) => api(path, 'PUT', { _rev: record._rev, data: { [field]: token + suffix } })
    const row = { collection, refusals: [] }
    report.rows.push(row)
    const baseline = await get()
    assert.ok(baseline.item.liveRevisionId && !baseline.item.draftRevisionId)
    const one = await put(baseline, 'one')
    const two = await put(one, 'two')
    const locked = state(await get())
    assert.equal(locked.live, baseline.item.liveRevisionId)
    assert.notEqual(locked.draft, one.item.draftRevisionId)
    row.reviewed = state(one)
    row.current = locked
    const refused = async (target, method, body, status, code) => {
      const result = await attempt(target, method, body)
      row.refusals.push([target === path ? 'save' : target.split('/').at(-1), ...result])
      output()
      assert.deepEqual(result, [status, code], collection + ' ' + method + ' ' + target)
      assert.deepEqual(state(await get()), locked)
    }
    for (const action of ['', '/publish', '/unpublish', '/discard-draft']) {
      const method = action ? 'POST' : 'PUT'
      const input = action ? {} : { data: { [field]: token + 'invalid' } }
      await refused(path + action, method, input, 428, 'REVISION_REQUIRED')
      if (action) await refused(path + action, method, undefined, 428, 'REVISION_REQUIRED')
      for (const _rev of ['', '  ', null, 0]) await refused(path + action, method, { ...input, _rev }, 428, 'REVISION_REQUIRED')
      await refused(path + action, method, { ...input, _rev: one._rev }, 409, 'CONFLICT')
    }
    await refused(path, 'PUT', { _rev: two._rev, status: 'draft', data: { [field]: token + 'mixed' } }, 422, 'SEPARATE_STATUS_CHANGE')
    await refused(path, 'PUT', { _rev: two._rev, overrideLock: true, data: { [field]: token + 'override' } }, 403, 'TAKEOVER_REQUIRED')
    await refused('/revisions/' + baseline.item.liveRevisionId + '/restore', 'POST', { _rev: two._rev }, 403, 'HISTORY_RESTORE_DISABLED')
    row.afterRefusals = await pages(paths, token)
    assert.ok(row.afterRefusals.every(page => !page.draftVisible))
    await api(path + '/discard-draft', 'POST', { _rev: two._rev })
    const discarded = await get()
    assert.equal(discarded.item.draftRevisionId, null)
    assert.equal(discarded.item.liveRevisionId, baseline.item.liveRevisionId)
    assert.deepEqual(discarded.item.data, baseline.item.data)
    row.discarded = state(discarded)
    row.afterDiscard = await pages(paths, token)
    assert.ok(row.afterDiscard.every(page => !page.draftVisible))
    const claims = ['left', 'right'].map(suffix => attempt(path, 'PUT', {
      _rev: discarded._rev, data: { [field]: token + suffix }
    }))
    row.concurrent = await Promise.all(claims)
    const winner = row.concurrent.findIndex(([status]) => status === 200)
    assert.deepEqual(row.concurrent.map(([status]) => status).sort(), [200, 409])
    const reviewed = await get()
    assert.equal(reviewed.item.data[field], token + ['left', 'right'][winner])
    assert.equal(reviewed.item.liveRevisionId, baseline.item.liveRevisionId)
    const targetRevision = reviewed.item.draftRevisionId
    await api(path + '/publish', 'POST', { _rev: reviewed._rev })
    const published = await get()
    assert.equal(published.item.draftRevisionId, null)
    assert.equal(published.item.liveRevisionId, targetRevision)
    assert.equal(published.item.data[field], reviewed.item.data[field])
    row.published = state(published)
    row.afterPublish = await pages(paths, token)
    assert.equal(row.afterPublish[0].draftVisible, true, collection + ' published marker')
    keep.set(path, { row, token, paths })
    row.ok = true
    console.log(collection, row.refusals.length, row.concurrent, row.afterPublish.map(page => page.draftVisible))
    output()
  }
  await api('/auth/logout', 'POST', {})
  await server.close()
  server = await astro(project, 'dev', port)
  api = await session({ origin })
  for (const [path, { row, token, paths }] of keep) {
    row.restarted = state(await api(path))
    assert.deepEqual(row.restarted, row.published)
    const publicPages = await pages(paths, token)
    assert.deepEqual(publicPages.map(page => page.draftVisible), row.afterPublish.map(page => page.draftVisible))
    row.restartAnonymous = publicPages.map(page => page.draftVisible)
  }
  assert.deepEqual(state(await api('/content/news/article-2729')), untouched)
  report.untouchedNewsDraft = true
  report.complete = true
} finally {
  await api('/auth/logout', 'POST', {}).catch(() => {})
  report.flags = server.flags()
  await server.close()
  report.end = new Date()
  output()
}
