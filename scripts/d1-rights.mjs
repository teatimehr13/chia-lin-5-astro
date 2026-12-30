// Exercise the same live entry as three principals. Verify every refusal by
// reading the content back with a distinct, authenticated admin session.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { startFour } from './four-lab.mjs'
import { actorRequests, editorSession } from './d1-rights-auth.mjs'

const port = 4661
const report = { start:new Date(), port, complete:false, cases:[] }
const save = () => writeFileSync('evidence/4d/security-rights-'+project.id+'.json',JSON.stringify(report,null,2)+'\n')
const { api, origin, server, project } = await startFour('rights',port,{version:'backup-4b/interactive'})
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const state = ({ item, _rev }) => ({
  live:item.liveRevisionId, draft:item.draftRevisionId, version:item.version, status:item.status,
  scheduled:item.scheduledAt, fields:hash([item.slug,item.data,item.references,item.liveData]), revision:hash(_rev)
})
const cases = [
  ['news_categories','shipping','title_zh'], ['products','product-89','title_zh'],
  ['news','article-2512','title_zh'], ['product_categories','nervous','title_zh'],
  ['site_settings','global','title_zh'], ['homepages',null,'heading_zh'], ['site_pages',null,'title_zh']
]
let editor, actors
const denied = [400,401,403,409,422]
const scheduledAt = new Date(Date.now()+7*86400000).toISOString()
async function exercise([collection,slug,field]) {
  const base = '/content/'+collection
  const entry = slug ? (await api(base+'/'+slug)).item : (await api(base+'?limit=10')).items.find(x=>x.status==='published'&&!x.draftRevisionId)
  const path = base+'/'+entry.id
  const before = await api(path)
  const restricted = ['product_categories','news_categories','site_settings'].includes(collection)
  const row = { collection, slug:entry.slug, restricted, initial:state(before), checks:[] }
  report.cases.push(row)
  assert.ok(!before.item.draftRevisionId && before.item.liveRevisionId && !before.item.scheduledAt)
  const check = async (role, method, suffix, body, expected, verify=false) => {
    const pre = verify && state(await api(path))
    const {status,code,data} = await actors[role](path+suffix,method,body)
    const item = {role,method,action:suffix.split('?')[0]||'entry',status,code,held:data?.heldByCaller,released:data?.released}
    row.checks.push(item)
    assert.ok([expected].flat().includes(status),collection+' '+JSON.stringify(item))
    if (verify) {
      assert.deepEqual(state(await api(path)),pre,JSON.stringify(item))
      item.unchanged = true
    }
    return data
  }
  const adminToken = 'admin-lock'
  const held = async () => assert.equal((await api(path+'/lock')).heldByCaller,true)
  const free = async () => assert.equal((await api(path+'/lock')).holder,null)
  assert.equal((await check('admin','POST','/lock',{token:adminToken},200)).heldByCaller,true)
  await check('anonymous','POST','/lock',{takeover:true},[401,403])
  await check('anonymous','DELETE','/lock',undefined,[401,403])
  await held()
  const other = await check('editor','DELETE','/lock?token='+adminToken,undefined,collection==='news_categories'?403:200)
  if (other) assert.equal(other.released,false)
  await held()
  if (restricted) {
    await check('editor','POST','/lock',{takeover:true},403)
    await check('editor','POST','/duplicate',{},403,true)
  } else {
    assert.equal((await check('editor','POST','/lock',{},200)).heldByCaller,false)
    await check('editor','PUT','',{_rev:before._rev,data:{[field]:'blocked while locked'}},409,true)
  }
  await held()
  assert.equal((await check('admin','DELETE','/lock?token='+adminToken,undefined,200)).released,true)
  await free()
  const saved = await check('admin','PUT','',{_rev:before._rev,data:{[field]:'D1-admin-'+collection}},200)
  const first = await api(path)
  assert.equal(first._rev,saved._rev)
  assert.equal(first.item.data[field],'D1-admin-'+collection)
  assert.ok(first.item.draftRevisionId)
  assert.equal(first.item.liveRevisionId,before.item.liveRevisionId)
  row.adminDraft = state(first)
  const rev = {_rev:first._rev}
  for (const role of ['anonymous','editor','admin']) {
    await check(role,'POST','/schedule',{...rev,scheduledAt},role==='anonymous'?[401,403]:422,true)
    if (role==='admin') continue
    const refused = role==='anonymous'?[401,403]:denied
    await check(role,'DELETE','/schedule',undefined,[401,403],true)
    await check(role,'POST','/discard-draft',rev,[401,403],true)
    for (const action of ['/publish','/unpublish']) await check(role,'POST',action,rev,refused,true)
    await check(role,'DELETE','',undefined,refused,true)
    await check(role,'DELETE','/permanent',undefined,refused,true)
    await check(role,'PUT','',{...rev,status:'draft',data:{[field]:'must not persist'}},refused,true)
    if (role==='anonymous'||restricted)
      await check(role,'PUT','',{...rev,data:{[field]:'forbidden field'}},refused,true)
  }
  if (!restricted) {
    assert.equal((await check('editor','POST','/lock',{token:'editor-lock'},200)).heldByCaller,true)
    assert.equal((await check('admin','DELETE','/lock',undefined,200)).released,false)
    assert.equal((await api(path+'/lock')).heldByCaller,false)
    await check('editor','PUT','',{...rev,data:{[field]:'D1-editor-'+collection}},200)
    const updated = await api(path)
    assert.equal(updated.item.data[field],'D1-editor-'+collection)
    assert.equal(updated.item.liveRevisionId,before.item.liveRevisionId)
    assert.notEqual(updated.item.draftRevisionId,first.item.draftRevisionId)
    row.editorDraft = state(updated)
    await check('editor','POST','/discard-draft',{_rev:updated._rev},403,true)
    await check('editor','POST','/publish',{_rev:updated._rev},422,true)
    assert.equal((await check('editor','DELETE','/lock?token=editor-lock',undefined,200)).released,true)
    await free()
  }
  if (collection==='news_categories') {
    await check('admin','DELETE','',undefined,409,true)
    await check('admin','DELETE','/permanent',undefined,409,true)
    await check('admin','POST','/unpublish',rev,409,true)
    await check('admin','PUT','',{...rev,slug:'changed',data:{[field]:'invalid'}},409,true)
    for (const result of row.checks.slice(-4)) assert.equal(result.code,'TOPIC_IN_USE')
  }
  await check('admin','POST','/discard-draft',{_rev:(await api(path))._rev},200)
  const end = row.restored = state(await api(path))
  for (const key of ['live','draft','fields','status','scheduled']) assert.equal(end[key],row.initial[key],key)
  console.log(collection,row.checks.length)
  save()
}
try {
  assert.equal(origin,'http://localhost:'+port)
  report.copy = project.id
  assert.equal((await api('/auth/me')).role,50)
  editor = await editorSession(origin,api)
  actors = actorRequests(origin,api,editor)
  const original = state(await api('/content/news/article-2729'))
  for (const data of cases) await exercise(data)
  assert.deepEqual(state(await api('/content/news/article-2729')),original)
  report.originalDraftUnchanged = true
  report.complete = true
} finally {
  try {
    await editor?.close()
    await api('/auth/logout','POST',{})
  } finally {
    await server.close()
    report.flags = server.flags()
    report.end = new Date()
    save()
  }
}
