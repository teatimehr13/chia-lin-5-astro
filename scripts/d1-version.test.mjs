import assert from 'node:assert/strict'
import { test } from 'node:test'
import { versionGuard } from '../src/approval/version.mjs'

const base = 'http://localhost:4677'
const path = '/_emdash/api/content/products/one'
const make = (method, action, payload, headers = {}) => {
  const url = new URL(path + action, base)
  const request = new Request(url, { method, headers, body: JSON.stringify(payload) })
  const query = {leftJoin(){return this},select(){return this},where(){return this},limit(){return this},
    async execute(){return [{slug:'one',live_revision_id:'published',draft:'{}'}]}}
  return { request, url, locals:{emdash:{db:{selectFrom(){return query}}}} }
}

test('an admin form without its compatibility guard cannot submit a recovered token', async () => {
  const referer = base + '/_emdash/admin/content/products/one?locale=zh-TW'
  for (const action of ['', '/publish/', '/unpublish', '/discard-draft?locale=zh-TW']) {
    const method = action ? 'POST' : 'PUT'
    const payload = { _rev: 'original', ...(!action && { data: { rank: 4 } }) }
    const response = await versionGuard(make(method, action, payload, { referer }))
    assert.equal(response.status, 428)
    assert.equal((await response.json()).error.code, 'EDITOR_UNAVAILABLE')
    const guarded = make(method, action, payload, { referer, 'X-ChiaLin-Editor': 'reviewed' })
    assert.equal(await versionGuard(guarded), undefined)
    assert.deepEqual(await guarded.request.json(), payload)
    const sorting = make(method, action, payload, { referer: base + '/catalog-order/' })
    assert.equal(await versionGuard(sorting), undefined)
    assert.equal((await versionGuard(make(method, action, {}, { referer, 'X-ChiaLin-Editor': 'reviewed' }))).status, 428)
  }
})
test('the version gate does not claim unrelated routes', async () => {
  for (const [method, action] of [['GET', ''], ['DELETE', '/lock'], ['POST', '/lock'], ['POST', '/preview-url'], ['DELETE', '/schedule'], ['POST', '/restore']]) {
    assert.equal(await versionGuard(make(method, action, undefined)), undefined)
  }
})
