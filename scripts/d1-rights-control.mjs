// Change only the two policy modules between boots, on a fresh private DB.
// The 4B source files are read-only inputs pinned by digest.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { startFour } from './four-lab.mjs'
import { root, astro } from './runtime.mjs'
import { session } from './local.mjs'
import { actorRequests, editorSession } from './d1-rights-auth.mjs'

const port = 4663, origin = 'http://localhost:' + port
const report = { start:new Date(), port, complete:false, boot:[], control:{}, fixed:{} }
const save = () => writeFileSync('evidence/4d/security-rights-control-'+project.id+'.json',JSON.stringify(report,null,2)+'\n')
const old = {
  'guard.mjs':'53cff7b887c5c7c45513a1f5dec51bde2b8cc50020164a50c653cbc7c6642e03',
  'plugin.mjs':'01048380f0889088645e8859e531653e3ed28834c085799b7f2aab23543b1c1f'
}
function install(project, baseline) {
  assert.equal(project.dir, resolve(root,'.local',project.id))
  const source = baseline ? resolve(root,'../chia-lin-4b-astro') : root
  const hashes = {}
  for (const name of Object.keys(old)) {
    const file = 'src/approval/' + name
    const content = readFileSync(resolve(source,file))
    hashes[name] = createHash('sha256').update(content).digest('hex')
    if (baseline) assert.equal(hashes[name], old[name])
    else assert.notEqual(hashes[name], old[name])
    writeFileSync(resolve(project.dir,file),content)
  }
  report.boot.push({ baseline, hashes, at:new Date() })
}
const { project, ...lab } = await startFour('rights',port,{
  version:'backup-4b/interactive', before:project => install(project,true)
})
let { api, server } = lab
let editor
const close = async () => {
  try {
    await editor?.close()
    editor = undefined
    await api('/auth/logout','POST',{})
  } finally {
    await server.close()
    report.boot.at(-1).flags = server.flags()
    assert.equal(server.flags().stopped,true)
  }
}
const path = '/content/news_categories/shipping', token = 'rights-4b'
const scheduledAt = new Date(Date.now()+7*86400000).toISOString()
try {
  report.copy = project.id
  assert.equal(lab.origin,origin)
  const before = report.control, after = report.fixed
  const original = await api(path)
  assert.equal(original.item.scheduledAt,null)
  const call = async (client, suffix, method, body, expected, into, label) => {
    const { status, code, data } = await client(path + suffix,method,body)
    into[label] = { status, code, released:data?.released, held:data?.heldByCaller }
    save()
    assert.equal(status,expected,label)
    return code
  }
  const baseline = actorRequests(origin,api,{})
  await call(baseline.admin,'/lock','POST',{ token },200,before,'lock')
  assert.equal(before.lock.held,true)
  assert.equal(await call(baseline.admin,'/lock?token='+token,'DELETE',undefined,409,before,'unlock'),'TOPIC_IN_USE')
  assert.equal(before.stillHeld=(await api(path+'/lock')).heldByCaller,true)
  await call(baseline.admin,'/schedule','POST',{ scheduledAt, _rev:original._rev },200,before,'schedule')
  assert.equal(await call(baseline.admin,'/schedule','DELETE',undefined,409,before,'cancel'),'TOPIC_IN_USE')
  before.stillScheduled = (await api(path)).item.scheduledAt
  assert.equal(Date.parse(before.stillScheduled),Date.parse(scheduledAt))
  await close()
  install(project,false)
  server = await astro(project,'dev',port)
  api = await session({origin})
  editor = await editorSession(origin,api)
  const fixed = actorRequests(origin,api,editor)
  after.reopened = { scheduled:(await api(path)).item.scheduledAt, held:(await api(path+'/lock')).heldByCaller }
  assert.equal(after.reopened.scheduled,before.stillScheduled)
  assert.equal(after.reopened.held,true)
  for (const role of ['editor','anonymous']) {
    const result = after[role] = {}
    await call(fixed[role],'/lock?token='+token,'DELETE',undefined,role==='editor'?403:401,result,'unlock')
    await call(fixed[role],'/schedule','DELETE',undefined,role==='editor'?403:401,result,'cancel')
    assert.equal(result.stillHeld=(await api(path+'/lock')).heldByCaller,true)
    assert.equal(result.stillScheduled=(await api(path)).item.scheduledAt,before.stillScheduled)
  }
  await call(fixed.admin,'/lock?token=another','DELETE',undefined,200,after,'wrongTab')
  assert.equal(after.wrongTab.released,false)
  await call(fixed.admin,'/lock?token='+token,'DELETE',undefined,200,after,'unlock')
  assert.equal(after.unlock.released,true)
  assert.equal(after.holder=(await api(path+'/lock')).holder,null)
  await call(fixed.admin,'/schedule','DELETE',undefined,200,after,'cancel')
  const cancelled = await api(path)
  assert.equal(after.scheduled=cancelled.item.scheduledAt,null)
  assert.equal(await call(fixed.admin,'/schedule','POST',{ scheduledAt, _rev:cancelled._rev },422,after,'rejectedSchedule'),'MANUAL_REVIEW_REQUIRED')
  const end = await api(path)
  assert.equal(end.item.scheduledAt,null)
  for (const key of ['data','status','draftRevisionId','liveRevisionId','version','slug']) assert.deepEqual(end.item[key],original.item[key])
  after.contentUnchanged = true
  report.complete = true
} finally {
  if (!server.flags().stopped) await close()
  report.end = new Date()
  save()
}
