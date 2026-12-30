// Compare the same interleaving with and without admission. Both are
// throwaway labs. Only their private code contains this test barrier.
import {makeFour} from './four-lab.mjs'
import {astro,root} from './runtime.mjs'
import {session} from './local.mjs'
import {status,fingerprint} from './d1-independent.mjs'
import {databaseFile} from './d1-install.mjs'
import {diagnose} from './p5-lock.mjs'
import {DatabaseSync} from 'node:sqlite'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import fs from 'node:fs'
assert.equal(process.argv.length,2)
const port=4756,origin='http://localhost:'+port
const base='/content/products/'
const report={started:new Date(),node:process.version,trials:[],complete:false}
const file=resolve(root,'evidence/5/lock-race-'+Date.now()+'.json')
fs.writeFileSync(file,JSON.stringify(report),{flag:'wx'})
async function trial(guarded){
  const p=makeFour('race',port)
  const guard=resolve(p.dir,'src/approval/reference.mjs')
  const source=fs.readFileSync(guard,'utf8')
  const record={id:p.id,guarded,files:fingerprint(p.dir)}
  report.trials.push(record)
  const control=guarded?'':'if(url.searchParams.has("hold"))return (await validate(collection,id,action,request,preflight))??pause().then(next)'
  const barrier=[
    'if(comparing&&url.searchParams.has("ready"))return Response.json({success:true,data:!!await env.DB.prepare("SELECT 1 FROM p5_barrier").first()})',
    'async function pause(){await env.DB.prepare("INSERT INTO p5_barrier VALUES (1)").run();await new Promise(done=>setTimeout(done,5000))}',
    control,'if(comparing){'].join('\n')
  const patched=source.replace('if(comparing){',barrier).replace('try{response=await next()}','if(url.searchParams.has("hold"))await pause();try{response=await next()}')
  assert(patched.includes('p5_barrier')&&patched.includes('await pause()'))
  const ddl=sql=>{
    const db=new DatabaseSync(databaseFile(p))
    try{db.exec(sql)}finally{db.close()}
  }
  ddl('CREATE TABLE p5_barrier (ready INTEGER PRIMARY KEY)')
  fs.writeFileSync(guard,patched)
  let server,api
  try{
    server=await astro(p,'dev',port)
    api=await session({origin})
    const owner=await api(base+'product-70'),target=await api(base+'product-81')
    const route=base+owner.item.id,other=base+target.item.id
    const change=status(api,route+'?hold=1','PUT',{_rev:owner._rev,data:{related:[target.item.translationGroup]}})
    let ready=false
    for(let i=0;i<30&&!ready;i++){await wait(100);ready=await api(route+'/compare?ready=1')}
    assert(ready,'Validation not reached')
    record.afterValidationDelete=await status(api,other,'DELETE')
    record.save=await change
    assert.deepEqual(record.save,[200])
    const staged=await api(route)
    assert.deepEqual(staged.item.data.related,[target.item.translationGroup])
    if(guarded){
      assert.deepEqual(record.afterValidationDelete,[409,'REFERENCE_BUSY'])
      record.afterSaveDelete=await status(api,other,'DELETE')
      assert.deepEqual(record.afterSaveDelete,[409,'PRODUCT_IN_USE'])
      record.concurrent=await Promise.all([1,2].map(()=>status(api,route+'/publish','POST',{_rev:staged._rev})))
      assert.deepEqual(record.concurrent.map(r=>r[0]).sort(),[200,409])
      assert.equal((await api(route)).item.liveRevisionId,staged.item.draftRevisionId)
      assert.equal((await api(other)).item.status,'published')
    }else{
      assert.deepEqual(record.afterValidationDelete,[200])
      assert.equal((await status(api,other))[0],404)
      record.draftRefersToDeleted=true
      record.blockedAtPublish=await status(api,route+'/publish','POST',{_rev:staged._rev})
      assert.deepEqual(record.blockedAtPublish,[409,'REFERENCE_UNAVAILABLE'])
    }
  }finally{
    await api?.('/auth/logout','POST',{}).catch(()=>{})
    await server?.close()
    await wait(2200)
    fs.writeFileSync(guard,source)
    ddl('DROP TABLE p5_barrier')
    assert.deepEqual(fingerprint(p.dir),record.files)
  }
  if(guarded)assert.equal(diagnose(p.id).held,0)
  else assert.throws(()=>diagnose(p.id),/Inactive reference target/)
  console.log(JSON.stringify(record))
}
try{
  await trial(false)
  await trial(true)
  report.complete=true
}catch(e){
  console.error('Stopped',e.name,e.code,e.stack?.match(/p5-lock-race.mjs:\d+/)?.[0])
  process.exitCode=1
}finally{
  report.ended=new Date()
  fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n')
}
