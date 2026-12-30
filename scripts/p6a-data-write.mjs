// Exercises installed EmDash handlers and unchanged project guards against the
// disposable Miniflare DB owned by p6a-data-test. No network, HTTP auth or login.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { Kysely } from 'kysely'
import { ContentRepository,handleContentGet,handleContentPublish } from 'emdash'
import { versionGuard,publicUrlGuard } from '../src/approval/version.mjs'
import { catalogGuard } from '../src/approval/guard.mjs'
import { verifySql } from './p6a-data.mjs'

// Resolve the Workers runtime import to our process-local binding for this test.
const binding='data:text/javascript,export const env={}'
const hook=registerHooks({resolve(name,ctx,next){
  if(name==='cloudflare:workers')return {url:binding,shortCircuit:true}
  return next(name,ctx)
}})
const {env}=await import(binding)
const {withReferenceGuard}=await import('../src/approval/reference.mjs')
const {codeGuard}=await import('../src/approval/code.mjs')
const {createDialect}=await import('@emdash-cms/cloudflare/db/d1')
hook.deregister()

export async function checkWrites(db,call,releaseFault){
  assert.equal(await db.prepare("SELECT count(*) n FROM users WHERE email='mock@example.invalid' AND role=50").first('n'),1)
  assert.equal(await db.prepare("SELECT count(*) n FROM ec_products WHERE slug LIKE 'trial-product-%'").first('n'),175)
  env.DB=db
  const sql=new Kysely({dialect:createDialect({binding:'DB'})})
  const repo=new ContentRepository(sql)
  const user={role:50,id:'01KEZZZZZZP6AX100000000001'}
  const get=async id=>{
    const result=await handleContentGet(sql,'products',id)
    assert(result.success,result.error?.code)
    return result.data
  }
  const request=async (path,method,body,next)=>{
    const url=new URL('/_emdash/api/content/'+path,'https://preview.example.invalid')
    const req=new Request(url,{method,body:body?JSON.stringify(body):undefined,headers:{'Content-Type':'application/json'}})
    const context={url,request:req,locals:{user,emdash:{db:sql}},params:{id:path.split('/')[1]}}
    const res=await versionGuard(context)??await withReferenceGuard(context,next,async()=>
      await catalogGuard(context)??await publicUrlGuard(context)??await codeGuard(context))
    const data=await res.json()
    return [res.status,data?.error?.code??'OK']
  }
  const result={}
  const lockCount=()=>db.prepare('SELECT count(*) n FROM chia_reference_write').first('n')
  const publicTitle=async code=>{
    const titles=[]
    for(const prefix of ['','/en']){
      const response=await call(prefix+'/index.json')
      assert.equal(response.status,200)
      const rows=await response.json()
      titles.push(rows.find(row=>row.code===code).title)
    }
    return titles
  }
  try{
    const initial=await get('trial-product-005'),other=await get('trial-product-175')
    const entry=initial.item.id, path='products/'+entry
    const target='products/'+other.item.id
    const stop=async()=>{throw Error('Unexpected admission')}
    const change={title_zh:'變更樣品 005',title_en:'Changed sample 005',related:[other.item.translationGroup]}
    const edits={_rev:initial._rev,data:change}
    result.noRevision=await request(path,'PUT',{data:change},stop)
    assert.deepEqual(result.noRevision,[428,'REVISION_REQUIRED'])
    result.selfReference=await request(path,'PUT',{_rev:initial._rev,data:{related:[entry]}},stop)
    assert.deepEqual(result.selfReference,[422,'INVALID_REFERENCE'])
    assert.equal(await lockCount(),0)

    // The promise barrier is after the real selection check, before staging.
    const entered=Promise.withResolvers(),resume=Promise.withResolvers()
    const save=request(path,'PUT',edits,async()=>{
      entered.resolve()
      await resume.promise
      await repo.updateDraftAware('products',entry,{data:change,revisionAuthorId:user.id})
      return Response.json({success:true})
    })
    try{
      await Promise.race([entered.promise,save.then(x=>{throw Error('Draft rejected '+x)})])
      result.busyDelete=await request(target,'DELETE',null,stop)
      assert.deepEqual(result.busyDelete,[409,'REFERENCE_BUSY'])
      assert.equal(await lockCount(),1)
    }finally{resume.resolve()}
    result.save=await save
    assert.deepEqual(result.save,[200,'OK'])
    result.referencedDelete=await request(target,'DELETE',null,stop)
    assert.deepEqual(result.referencedDelete,[409,'PRODUCT_IN_USE'])
    assert.deepEqual(await publicTitle('TRIAL-005'),['演練樣品 005','Trial sample 005'])
    const draft=await get(entry)
    assert(draft.item.draftRevisionId&&draft.item.liveRevisionId===initial.item.liveRevisionId)
    const publish=async (_rev,lose=false)=>request(path+'/publish','POST',{_rev},async()=>{
      const published=await handleContentPublish(sql,'products',entry,{_rev})
      if(lose&&published.success)throw Error('Synthetic lost response after commit')
      const status=published.success?200:published.error.code==='CONFLICT'?409:500
      return Response.json(published,{status})
    })
    result.stale=await publish(initial._rev)
    assert.deepEqual(result.stale,[409,'CONFLICT'])
    assert.equal(await lockCount(),0)
    const pair=await Promise.all([publish(draft._rev),publish(draft._rev)])
    result.concurrent=pair.sort((a,b)=>a[0]-b[0])
    assert.equal(pair[0][0],200)
    assert.equal(pair[1][0],409)
    assert(['CONFLICT','REFERENCE_BUSY'].includes(pair[1][1]))
    const accepted=await get(entry)
    assert.equal(accepted.item.liveRevisionId,draft.item.draftRevisionId)
    assert.equal(accepted.item.draftRevisionId,null)
    assert.deepEqual(accepted.item.data.related,change.related)
    assert.deepEqual(await publicTitle('TRIAL-005'),[change.title_zh,change.title_en])
    assert.equal(await lockCount(),0)
    const valid=await db.prepare(verifySql).first()
    assert.equal(valid.mismatches,0)
    assert.equal(valid.broken_links,0)

    const second={...change,title_zh:'事故樣品 005',title_en:'Fault sample 005'}
    await repo.updateDraftAware('products',entry,{data:second,revisionAuthorId:user.id})
    const pending=await get(entry)
    if(releaseFault){
      // Only on this disposable database. No automatic unlock or replay.
      await db.prepare('CREATE TRIGGER synthetic_release_failure BEFORE DELETE ON chia_reference_write BEGIN SELECT RAISE(IGNORE); END').run()
    }
    result.fault=await publish(pending._rev,!releaseFault)
    assert.deepEqual(result.fault,[500,releaseFault?'REFERENCE_RELEASE_UNKNOWN':'REFERENCE_WRITE_UNKNOWN'])
    const final=await get(entry)
    assert.equal(final.item.liveRevisionId,pending.item.draftRevisionId)
    assert.equal(final.item.draftRevisionId,null)
    assert.deepEqual(await publicTitle('TRIAL-005'),[second.title_zh,second.title_en])
    result.blocked=await request(target,'DELETE',null,stop)
    assert.deepEqual(result.blocked,[409,'REFERENCE_BUSY'])
    assert.equal(await lockCount(),1)
    const after=await db.prepare(verifySql).first()
    assert.equal(after.mismatches,0)
    assert.equal(after.broken_links,0)
    return {...result,publicBothLanguagesChanged:true,acceptedDraftIsLive:true,pending:false,
      finalRevisions:after.revisions,retainedLocks:after.locks,liveMismatches:after.mismatches,brokenLinks:after.broken_links}
  }finally{
    await sql.destroy()
    delete env.DB
  }
}
