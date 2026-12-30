// The real guard and SQL, using an ephemeral SQLite database and a minimal
// D1 return-value adapter. Integration cases use local workerd separately.
import assert from 'node:assert/strict'
import test from 'node:test'
import {DatabaseSync} from 'node:sqlite'
import {registerHooks} from 'node:module'
const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier==='cloudflare:workers')return {url:'data:text/javascript,export const env={}',shortCircuit:true}
  return next(specifier,context)
}})
const {env}=await import('cloudflare:workers')
const {withReferenceGuard}=await import('../src/approval/reference.mjs')
hooks.deregister()
const send=status=>new Response(null,{status})
const noop=async()=>{}
const code=async r=>(await r.json()).error.code
function fixture(t){
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec('CREATE TABLE chia_reference_write(id INTEGER PRIMARY KEY CHECK(id=1),token TEXT NOT NULL,acquired_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)')
  const sql=[]
  env.DB={prepare(query){
    sql.push(query)
    const stmt=db.prepare(query)
    return {first:async()=>stmt.get(),bind:token=>({run:async()=>({success:true,meta:stmt.run(token)})})}
  }}
  const call=(next,check=noop,path='news/row/publish',method='POST',user=true)=>withReferenceGuard({
    url:new URL('http://localhost:4755/_emdash/api/content/'+path),
    request:{method},locals:{user:user?{id:'actor'}:null}},next,check)
  return {db,call,sql,held:()=>db.prepare('SELECT token FROM chia_reference_write').get()?.token}
}

test('routine writes require exactly two slot statements. Read-only failures and business denials give the slot back',async t=>{
  const {call,sql,held}=fixture(t)
  assert.equal((await call(()=>send(200))).status,200)
  assert.equal(sql.length,2)
  for(const check of [async()=>send(503),async()=>{throw Error('read failed')}]){
    const r=await call(()=>assert.fail('unexpected native write'),check)
    assert.equal(r.status,503)
    assert(!held())
  }
  for(const status of [400,401,403,404,409,422,428]){
    assert.equal((await call(()=>send(status))).status,status)
    assert(!held())
  }
})
test('no slot for unrelated routes, native edit locks, previews, anonymous or comparisons',async t=>{
  const {call,sql,held}=fixture(t)
  for(const path of ['site_pages/example','products/example/lock','news/example/preview-url']){
    assert.equal((await call(()=>send(201),noop,path)).status,201)
  }
  assert.equal((await call(()=>send(200),noop,'news/example','DELETE',false)).status,401)
  assert.equal(sql.length,0)
  assert.equal((await call(()=>send(200),noop,'news/example/compare','GET')).status,200)
  assert(!held())
  assert.equal(sql.length,1)
})
test('in-flight operations across all five collections exclude one another. An old lock never expires',async t=>{
  const {db,held,call}=fixture(t)
  const entered=Promise.withResolvers(),exit=Promise.withResolvers()
  const pending=call(async()=>{entered.resolve();await exit.promise;return send(200)})
  await entered.promise
  const owner=held()
  db.exec("UPDATE chia_reference_write SET acquired_at='1970-01-01 00:00:00'")
  for(const name of ['products','news','news_categories','homepages','product_categories']){
    assert.equal(await code(await call(()=>send(200),noop,name+'/other','DELETE')),'REFERENCE_BUSY')
    assert.equal(held(),owner)
  }
  assert.equal(await code(await call(()=>send(200),noop,'news/item/compare','GET')),'REFERENCE_BUSY')
  exit.resolve()
  assert.equal((await pending).status,200)
  assert(!held())
})
test('lost acknowledgement of acquisition stops before mutation, even when the INSERT committed',async t=>{
  const {call,held}=fixture(t)
  const {prepare}=env.DB
  env.DB.prepare=query=>({bind:token=>({run:async()=>{
    await prepare(query).bind(token).run()
    throw Error('ack lost')
  }})})
  let writes=0
  assert.equal(await code(await call(()=>{writes++;return send(200)})),'REFERENCE_ACQUIRE_UNKNOWN')
  assert(held())
  assert.equal(writes,0)
})
test('missing lock table returns controlled errors for compare and write',async t=>{
  const {db,call}=fixture(t)
  db.exec('DROP TABLE chia_reference_write')
  assert.equal(await code(await call(()=>send(200),noop,'news/item/compare','GET')),'REFERENCE_CHECK_FAILED')
  assert.equal(await code(await call(()=>send(200))),'REFERENCE_ACQUIRE_UNKNOWN')
})
for(const error of [500,503,408,'throw'])test('unknown mutation '+error+' keeps slot and suppresses engine details',async t=>{
  const {call,held}=fixture(t)
  const r=await call(()=>{if(error==='throw')throw Error('private');return send(error)})
  assert.equal(r.status,500)
  assert.match(r.headers.get('cache-control'),/no-store/)
  assert.equal(await code(r.clone()),'REFERENCE_WRITE_UNKNOWN')
  const body=await r.text()
  assert(held()&&!body.includes(held())&&!body.includes('private'))
  assert.equal(await code(await call(()=>send(200))),'REFERENCE_BUSY')
})
test('replacement owner cannot be deleted and a zero-row release cannot report success',async t=>{
  const {db,call,held}=fixture(t)
  const r=await call(()=>{
    db.exec("UPDATE chia_reference_write SET token='replacement'")
    return send(200)
  })
  assert.equal(r.status,500)
  assert.equal(await code(r),'REFERENCE_RELEASE_UNKNOWN')
  assert.equal(held(),'replacement')
})
test('release reply lost after DELETE does not claim a retained lock or retry',async t=>{
  const {call,held,sql}=fixture(t)
  const {prepare}=env.DB
  env.DB.prepare=query=>query.startsWith('DELETE')?{bind:token=>({run:async()=>{
    await prepare(query).bind(token).run()
    throw Error('lost reply')
  }})}:prepare(query)
  const r=await call(()=>send(200))
  assert.equal(await code(r),'REFERENCE_RELEASE_UNKNOWN')
  assert(!held())
  assert.equal(sql.length,2)
})
