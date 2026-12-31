import test from 'node:test'
import assert from 'node:assert/strict'
import { approval } from './index.mjs'
import { createPlugin } from './plugin.mjs'
import { catalogGuard } from './guard.mjs'

const plugin = createPlugin()
const invoke = (hook, event) => plugin.hooks['content:' + hook].handler(event)
const admin = { id: 'supervisor', role: 50 }
const editor = { id: 'editor', role: 40 }

test('EmDash resolved the configured native plugin and five abort-on-error hooks', () => {
  assert.equal(plugin.id, approval().id)
  assert.equal(plugin.version, approval().version)
  assert.equal(Object.keys(plugin.hooks).length, 5)
  for (const hook of Object.values(plugin.hooks)) assert.equal(hook.errorPolicy, 'abort')
})

const collections = ['products', 'product_categories','news_categories','homepages','site_settings','site_pages','news']
for (const collection of collections) {
  test(collection + ' requires an authenticated admin to publish, unpublish or trash and refuses all automatic schedules', async () => {
    for (const actor of [undefined, {}, { role: 50 }, { id: 'contributor', role: 20 }, { id: 'author', role: 30 }, editor]) {
      const e = { collection, actor, content: { role: 50, actor: admin } }
      for (const hook of ['beforePublish', 'beforeUnpublish']) {
        assert.equal((await invoke(hook, e)).cancel, true)
        assert.equal(await invoke(hook, { ...e, actor: admin }), undefined)
      }
      assert.equal((await invoke('beforeSchedule', e)).cancel, true)
      assert.equal((await invoke('beforeSchedule', { ...e, actor: admin })).cancel, true)
      assert.equal(await invoke('beforeDelete', e), false)
      assert.equal(await invoke('beforeDelete', { ...e, actor: admin }), true)
    }
  })
}

test('a scheduler, plugin or internal task without a user cannot promote a changed draft', async () => {
  for (const source of ['scheduler', 'plugin', 'system']) {
    const result = await invoke('beforePublish', { collection: 'products', origin: { source } })
    assert.equal(result.cancel, true)
  }
})

test('category save rejects a non-admin or a mixed editing session', async () => {
  const save = (actor, editedBy) => invoke('beforeSave', { collection: 'product_categories', actor, editedBy })
  for (const actor of [undefined, editor, admin]) {
    await assert.rejects(save(actor, [editor.id]), { name: 'ContentSaveRejectedError' })
  }
  assert.equal(await save(admin, [admin.id]), undefined)
  assert.equal(await invoke('beforeSave', { collection: 'products', actor: editor }), undefined)
})

test('site settings accept only supported menus and public web links', async () => {
  const save = content => invoke('beforeSave',{collection:'site_settings',actor:admin,content})
  for (const content of [{footer_menu:'unknown'},{social:[{platform:'X',url:'javascript:void(0)'}]},
    {social:[{platform:'undefined',url:'https://example.org'}]},{social:'bad'}])
    await assert.rejects(save(content),{name:'ContentSaveRejectedError'})
  assert.equal(await save({footer_menu:'header',social:[{platform:'LINE',url:'https://example.org'}]}),undefined)
})

test('a submitted product album controls its cover, including removal of the last photo', async () => {
  const save = content => invoke('beforeSave', { collection:'products', actor:editor, content })
  const old = { id:'a' }, next = { id:'b' }
  const gallery = [{ photo:next }, { photo:old }]
  assert.deepEqual(await save({ title_zh:'品名', photo:old, gallery }), { title_zh:'品名', photo:next, gallery })
  assert.equal((await save({ gallery:[{ photo:null }, ...gallery] })).photo, next)
  assert.equal((await save({ photo:old, gallery:[] })).photo, null)
  assert.equal(await save({ rank:10 }), undefined)
  assert.equal(await save({ photo:old, gallery:null }), undefined)
})

test('out-of-scope collections keep their default behavior', async () => {
  const event = { collection: 'out_of_scope', actor: editor }
  for (const hook of ['beforePublish', 'beforeSchedule', 'beforeUnpublish', 'beforeSave']) {
    assert.equal(await invoke(hook, event), undefined)
  }
  assert.equal(await invoke('beforeDelete', event), true)
})

const guard = (method, path, user, emdash) => catalogGuard({
  request: { method }, url: new URL('/_emdash/api' + path, 'http://localhost:4521'),
  params: { id: 'sample', revisionId: 'history' }, locals: { user, emdash }
})

test('supplementary guard leaves catalogue reads, uploads and product saves to EmDash', async () => {
  for (const [method, path] of [['GET', '/content/products'], ['POST', '/media'],
    ['PUT', '/content/products/sample'], ['DELETE', '/content/news/sample']]) {
    assert.equal(await guard(method, path, editor), undefined)
  }
})

test('destructive media and category operations and schedule cancellation require an admin identity', async () => {
  for (const [method, path] of [['DELETE', '/media/sample/'], ['PUT', '/media/sample/replace'],
    ['DELETE', '/content/products/sample/schedule'], ['DELETE', '/content/product_categories/sample/permanent']]) {
    for (const actor of [undefined, { role: 50 }, editor]) {
      const response = await guard(method, path, actor)
      assert.equal(response.status, 403)
      assert.equal((await response.json()).error.code, 'ADMIN_REQUIRED')
    }
  }
})

test('incomplete reference reads do not authorize deletion', async () => {
  for (const route of ['/media/sample', '/content/product_categories/sample',
    '/content/news_categories/sample', '/content/news_categories/sample/permanent/']) {
    const response = await guard('DELETE', route, admin, {})
    assert.equal(response.status, 503)
    assert.equal((await response.json()).error.code, 'REFERENCE_CHECK_FAILED')
  }
})

test('schedule cancellation, draft discard and protected locks follow route-specific permissions', async () => {
  for (const collection of collections) {
    const path = '/content/' + collection + '/sample/'
    const restricted = ['product_categories','site_settings','news_categories'].includes(collection)
    for (const user of [admin, editor, undefined]) {
      const rejected = await guard('POST', path + 'schedule', user)
      assert.equal(rejected.status, 422)
      assert.equal((await rejected.json()).error.code, 'MANUAL_REVIEW_REQUIRED')
      assert.equal((await guard('DELETE', path + 'schedule/?locale=zh-TW', user))?.status, user === admin ? undefined : 403)
      assert.equal((await guard('POST', path + 'discard-draft', user))?.status, user === admin ? undefined : 403)
      for (const action of ['lock','duplicate'])
        assert.equal((await guard('POST', path + action, user))?.status, restricted && user !== admin ? 403 : undefined)
    }
    assert.equal(await guard('DELETE', path + 'lock/?token=test', admin), undefined)
  }
  assert.equal(await guard('POST', '/content/other/sample/schedule', editor), undefined)
})

test('only admins can restore a category from trash, product restore keeps native behavior', async () => {
  const path = '/content/product_categories/sample/restore'
  assert.equal((await guard('POST', path, editor)).status, 403)
  assert.equal(await guard('POST', path, admin), undefined)
  assert.equal(await guard('POST', '/content/products/sample/restore', editor), undefined)
})
