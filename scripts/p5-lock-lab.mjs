// Only newly minted local labs. No account/URL/database inputs. Faults use
// disposable copies. No browser cookies, query text or draft data in evidence.
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import fs from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {astro,root} from './runtime.mjs'
import {makeFour,emptyFour} from './four-lab.mjs'
import {databaseFile,installD1} from './d1-install.mjs'
import {session} from './local.mjs'
import {fingerprint,hash,status} from './d1-independent.mjs'
import {diagnose,recover} from './p5-lock.mjs'
import paths from '../src/site/paths.json' with {type:'json'}

const mode=process.argv[2]
const port={before:4755,after:4756,stop:4757,backup:4755}[mode]
assert(Number.isInteger(port)&&process.argv.length===3)
const project=makeFour('lock',port)
const stem=resolve(root,'evidence/5/lock-'+mode+'-'+project.id)
const report={started:new Date(),mode,source:project.id,port,node:process.version,files:fingerprint(project.dir),steps:[],complete:false}
fs.writeFileSync(stem+'.json',JSON.stringify(report),{flag:'wx'})
const save=()=>fs.writeFileSync(stem+'.json',JSON.stringify(report,null,2)+'\n')
const log=(step,data)=>{
  report.steps.push({at:new Date(),step,data})
  console.log(step,JSON.stringify(data).slice(0,160))
  save()
}
const offline=sql=>{
  const db=new DatabaseSync(databaseFile(project))
  try{db.exec(sql)}finally{db.close()}
}
const serve=async(p,fn)=>{
  const num=p===project?port:4758
  const origin='http://localhost:'+num
  const server=await astro(p,'dev',num)
  let api
  try{
    api=await session({origin})
    await fn(api,origin,server)
  }finally{
    if(api&&!server.flags().stopped)await api('/auth/logout','POST',{}).catch(()=>{})
    await server.close()
    await wait(2200)
    log('stopped',{copy:p.id,...server.flags()})
  }
}
const base='/content/products/'
const page=paths.products.find(x=>x.code==='70')
async function visible(origin,updated){
  const result={}
  for(const lang of ['zh','en']){
    const prefix=lang==='zh'?'':'/en'
    const get=async path=>{
      const url=new URL(path,origin)
      assert.equal(url.origin,origin)
      const r=await fetch(url,{redirect:'manual'})
      assert.equal(r.status,200)
      assert.match(r.headers.get('cache-control')??'',/no-store/)
      return r.text()
    }
    const [index,detail]=await Promise.all([get(prefix+'/index.json'),get(page[lang])])
    const row=JSON.parse(index).find(r=>r.code==='70')
    const groups=row.categories.map(c=>c.slug)
    assert.deepEqual(groups,updated?['errr']:['nervous','antidepressants'])
    const related=[...detail.matchAll(/<article data-code="([^"]+)"/g)].map(m=>m[1])
    if(updated)assert.deepEqual(related,['234','233'])
    result[lang]={index:hash(index),title:hash(row.title),groups,related}
  }
  return result
}
const consent='--frozen-and-reviewed'
const guard=resolve(project.dir,'src/approval/reference.mjs')
const original=fs.readFileSync(guard,'utf8')
const updated=mode==='after'
let route,prior,reviewed,selected,baseline,publicAfter
async function publishBrowser(origin){
  const {localBrowser}=await import('./browser.mjs')
  const {browser,page}=await localBrowser(origin)
  try{
    page.setDefaultTimeout(45000)
    let publications=0
    const sending=req=>req.method()==='POST'&&new URL(req.url()).pathname==='/_emdash/api'+route+'/publish'
    page.on('request',req=>{if(sending(req))publications++})
    await page.goto('/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin'+route+'?locale=zh-TW')
    await page.locator('[data-cl-translation][data-compared=true]').waitFor({state:'attached'})
    await page.getByRole('button',{name:/^(發佈變更|Publish changes)$/}).first().click()
    const [r]=await Promise.all([page.waitForResponse(r=>sending(r.request())),page.locator('[data-confirm-action]').click()])
    assert.equal(r.status(),500)
    assert.match(r.headers()['cache-control']??'',/no-store/)
    const body=await r.json()
    assert.equal(body.error.code,'REFERENCE_RELEASE_UNKNOWN')
    assert(!/token|sqlite|trigger|D1_ERROR|[0-9a-f]{8}-/i.test(JSON.stringify(body)))
    const warning=page.locator('[data-cl-conflict=RESULT_UNKNOWN]')
    await warning.waitFor()
    assert.match(await warning.innerText(),/可能已發布/)
    await warning.screenshot({path:stem+'.png',animations:'disabled'})
    await page.keyboard.press('Control+s')
    await page.waitForTimeout(2500)
    assert.equal(publications,1)
    log('Chrome real release failure',{chrome:browser.version(),status:r.status(),code:body.error.code,publications,protected:true})
  }finally{await browser.close()}
}
async function stage(api,origin,server){
  prior=await api(base+'product-70')
  route=base+prior.item.id
  baseline=await visible(origin,false)
  const lookup=async path=>(await api(path)).item.translationGroup
  selected={rank:7321,categories:[await lookup('/content/product_categories/errr')],
    related:[await lookup(base+'product-234'),await lookup(base+'product-233')]}
  // Read-only preflight error, missing version and invalid references must not
  // strand a lock. Anonymous callers must not learn lock state.
  assert.deepEqual(await status(api,base+'missing','PUT',{_rev:prior._rev,data:selected}),[503,'REFERENCE_CHECK_FAILED'])
  assert.deepEqual(await status(api,route+'/publish','POST',{}),[428,'REVISION_REQUIRED'])
  assert.deepEqual(await status(api,route,'PUT',{_rev:prior._rev,data:{related:['missing']}}),[409,'REFERENCE_UNAVAILABLE'])
  reviewed=await api(route,'PUT',{_rev:prior._rev,data:selected})
  assert(reviewed.item.draftRevisionId&&reviewed.item.draftRevisionId!==prior.item.liveRevisionId)
  assert.deepEqual(await visible(origin,false),baseline)
  log('preflight error and business denials released. Draft invisible',{denials:[503,428,409],baseline})
  const publish=()=>status(api,route+'/publish','POST',{_rev:reviewed._rev})
  if(mode==='stop'){
    const pending=publish().catch(()=>['disconnected'])
    let busy=false
    for(let i=0;i<40&&!busy;i++){
      await wait(100)
      busy=(await status(api,route+'/compare'))[1]==='REFERENCE_BUSY'
    }
    assert(busy)
    await server.close()
    assert.deepEqual(await pending,['disconnected'])
    log('hard stop after lock acquisition, before native call',{busy,disconnected:true})
    return
  }
  if(updated)await publishBrowser(origin)
  else{
    const reply=await publish()
    assert.deepEqual(reply,[500,'REFERENCE_WRITE_UNKNOWN'])
    log('native statement aborted',reply)
  }
  publicAfter=await visible(origin,updated)
  if(!updated)assert.deepEqual(publicAfter,baseline)
  log('after failure',publicAfter)
}
async function restart(api,origin){
  const row=await api(route)
  assert.equal(row.item.liveRevisionId,updated?reviewed.item.draftRevisionId:prior.item.liveRevisionId)
  assert.equal(row.item.draftRevisionId,updated?null:reviewed.item.draftRevisionId)
  assert.deepEqual(await visible(origin,updated),publicAfter??baseline)
  const other=await api(base+'product-81')
  const denied=await Promise.all([status(api,route+'/publish','POST',{_rev:reviewed._rev}),
    status(api,base+other.item.id,'PUT',{_rev:other._rev,data:{rank:456}}),
    status(api,'/content/news/article-2516','DELETE'),status(api,route+'/compare')])
  for(const result of denied)assert.deepEqual(result,[409,'REFERENCE_BUSY'])
  assert.equal((await api(route))._rev,row._rev)
  assert.equal((await api(base+other.item.id))._rev,other._rev)
  const anon=await fetch(origin+'/_emdash/api'+route+'/publish',{method:'POST',redirect:'manual',
    headers:{origin,'content-type':'application/json','X-EmDash-Request':'1'},body:JSON.stringify({_rev:reviewed._rev})})
  assert.equal(anon.status,401)
  log('restart and held slot',{published:updated,pending:!updated,denied,anonymous:anon.status})
}
async function prove(api,origin){
  const p=await api(route)
  assert.equal(p.item.liveRevisionId,updated?reviewed.item.draftRevisionId:prior.item.liveRevisionId)
  assert.equal(p.item.draftRevisionId,updated?null:reviewed.item.draftRevisionId)
  for(const [key,value] of Object.entries(selected))assert.deepEqual(p.item.data[key],value)
  assert.deepEqual(await visible(origin,updated),publicAfter??baseline)
  assert.equal((await status(api,route+'/publish','POST',{_rev:prior._rev}))[0],409)
  const current=await api(base+'product-81')
  const another=base+current.item.id
  const saved=await api(another,'PUT',{_rev:current._rev,data:{rank:456}})
  await api(another+'/discard-draft','POST',{_rev:saved._rev})
  assert.equal((await api(another)).item.liveRevisionId,current.item.liveRevisionId)
  assert.equal((await api(route))._rev,p._rev)
  assert.deepEqual(await visible(origin,updated),publicAfter??baseline)
  log('isolated target reopened',{staleRejected:true,saveAndDiscard:true,published:updated,pending:!updated,originalReplayed:false})
}
async function publication(){
  const marker='if (insert.meta.changes!==1) return busy()'
  assert(original.includes(marker))
  if(mode==='stop')fs.writeFileSync(guard,original.replace(marker,marker+"\n  if(operation==='publish')await new Promise(resolve=>setTimeout(resolve,90000))"))
  else offline("CREATE TRIGGER p5_fault "+(updated?
    "BEFORE DELETE ON chia_reference_write WHEN EXISTS(SELECT 1 FROM ec_products WHERE slug='product-70' AND rank=7321)":
    "BEFORE UPDATE OF live_revision_id ON ec_products WHEN OLD.slug='product-70' AND NEW.rank=7321")+
    " BEGIN SELECT RAISE(ABORT,'private local fault'); END")
  try{await serve(project,stage)}
  finally{
    if(mode==='stop')fs.writeFileSync(guard,original)
    else offline('DROP TRIGGER p5_fault')
  }
  assert.throws(()=>installD1(project),/Interrupted write requires offline review/)
  await serve(project,restart)
  const d=diagnose(project.id)
  assert.equal(d.held,1)
  assert.equal(d.operation,'publish')
  assert.equal(d.pointers.entry,prior.item.id)
  assert.equal(d.pointers.live,updated?reviewed.item.draftRevisionId:prior.item.liveRevisionId)
  assert.equal(d.pointers.draft,updated?null:reviewed.item.draftRevisionId)
  log('offline review',{held:d.held,acquiredUTC:d.acquiredUTC,collection:d.collection,operation:d.operation,
    approvedIsLive:updated,revisions:d.revisions,ordered:d.ordered,pending:d.pending})
  const decision=updated?'published':'pending'
  const args=[project.id,d.digest,decision,prior.item.liveRevisionId,reviewed.item.draftRevisionId,consent]
  const negatives=[[0,'../db'],[1,'0'.repeat(64)],[2,updated?'pending':'published'],[3,reviewed.item.draftRevisionId],[4,'unknown'],[5,'']]
  for(const [i,value] of negatives)await assert.rejects(recover(...args.with(i,value)))
  assert.equal(diagnose(project.id).digest,d.digest)
  log('refused six invalid recovery decisions',{sourcePreserved:true})
  const result=await recover(...args)
  log('new copy',{id:result.target.id,verified:result.verified,decision,dataSHA256:result.dataSHA256,sourcePreserved:result.sourcePreserved,sessionStoreCopied:result.sessionStoreCopied})
  await serve(result.target,prove)
  assert.equal(diagnose(project.id).digest,d.digest)
  assert.equal(diagnose(result.target.id).held,0)
}
async function backupCase(){
  // This must be the same stopped snapshot. Two independent migrations can
  // have different operational metadata even if public content is identical.
  const clean=emptyFour(port)
  const store=p=>resolve(p.dir,'.local/db',p.id,'v3')
  for(const kind of ['d1','r2'])fs.cpSync(resolve(store(project),kind),resolve(store(clean),kind),{recursive:true,force:false,errorOnExist:true})
  const b=diagnose(clean.id)
  offline("INSERT INTO chia_reference_write(id,token,acquired_at) VALUES(1,'legacy','2001-01-01 00:00:00')")
  const d=diagnose(project.id)
  assert.equal(d.held,1)
  const args=[project.id,d.digest,'backup',clean.id,b.digest,consent]
  await assert.rejects(recover(...args.with(2,'published')),/known publication/)
  await assert.rejects(recover(...args.with(4,'bad')),/reviewed unlocked backup/)
  const restored=await recover(...args)
  log('old unlabelled slot. Rebuilt only from matching clean backup',{backup:clean.id,verified:restored.verified,
    target:restored.target.id,sourcePreserved:restored.sourcePreserved,sessionStoreCopied:restored.sessionStoreCopied})
  await serve(restored.target,async api=>{
    const p=await api(base+'product-70')
    const edit=await api(base+p.item.id,'PUT',{_rev:p._rev,data:{rank:123}})
    await api(base+p.item.id+'/discard-draft','POST',{_rev:edit._rev})
  })
  const changed=diagnose(restored.target.id)
  await assert.rejects(recover(...args.with(3,restored.target.id).with(4,changed.digest)),/Backup differs/)
  assert.equal(diagnose(project.id).digest,d.digest)
  assert.equal(diagnose(clean.id).digest,b.digest)
  log('different backup refused',{sourceStillLocked:true,cleanBackupPreserved:true})
}
try{
  if(mode==='backup')await backupCase()
  else await publication()
  assert.deepEqual(fingerprint(project.dir),report.files)
  report.complete=true
}catch(e){
  // No raw errors from the CMS, DB or browser in public evidence.
  const location=e.stack?.split('\n').find(l=>l.includes('p5-lock')&&l.includes('at '))?.match(/p5-lock[-\w]*\.mjs:\d+/)?.[0]
  console.error('Stopped',e.name,e.code,location,['Server exited','Local startup timeout'].includes(e.message)?e.message:'')
  process.exitCode=1
}finally{report.ended=new Date();save()}
