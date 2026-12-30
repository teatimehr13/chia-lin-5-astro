// All writes go to a newly minted private lab. Only created synthetic entries
// are edited. A trigger in the stopped copy ignores one lock release (0 rows).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {resolve} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as wait} from 'node:timers/promises'
import {createHash} from 'node:crypto'
import {ownPorts} from './p5-independent-replay.mjs'
import {makeFour} from './four-lab.mjs'
import {session} from './local.mjs'
import {astro,root} from './runtime.mjs'
import {databaseFile} from './d1-install.mjs'
import {fingerprint,status,hash} from './d1-independent.mjs'
import {localBrowser} from './browser.mjs'
import {variant} from '../src/images/pictures.ts'

const hook=ownPorts('lock')
const {diagnose,recover}=await import('./p5-lock.mjs')
hook.deregister()
assert(!Object.keys(process.env).some(k=>/^CHIA_(?:SITE_URL|CLOUD|SETUP_|PUBLIC_)/i.test(k)))
process.env.CHIA_TEST_INQUIRY='1'
const port=4780
const p=makeFour('independent',port)
const stem=resolve(root,'evidence/5/independent-fault-'+p.id)
const report={start:new Date(),node:process.version,id:p.id,files:fingerprint(p.dir),checks:[],complete:false}
const save=()=>fs.writeFileSync(stem+'.json',JSON.stringify(report,null,2)+'\n')
const note=(operation,data)=>{report.checks.push({operation,at:new Date(),...data});save();console.log(operation,JSON.stringify(data))}
const sha=b=>createHash('sha256').update(b).digest('hex')
let serving=false,origin
const offline=(project,fn,readOnly=true)=>{
  assert(!serving)
  const db=new DatabaseSync(databaseFile(project),{readOnly})
  try{return fn(db)}finally{db.close()}
}
const catalogDigest=db=>hash(db.prepare("SELECT * FROM ec_products WHERE slug<>'local-qa-5' ORDER BY id").all())
const original=offline(p,catalogDigest)
const serve=async(project,fn)=>{
  const n=project===p?port:4782
  origin='http://localhost:'+n
  const server=await astro(project,'dev',n)
  serving=true
  let api
  try{api=await session({origin});await fn(api)}
  finally{
    if(api)await api('/auth/logout','POST',{}).catch(()=>{})
    await server.close()
    await wait(2750)
    serving=false
    note('stopped',{n,id:project.id,...server.flags()})
  }
}
const fetchHere=async(path,expected=200,options={})=>{
  const url=new URL(path,origin)
  assert.equal(url.origin,origin)
  const r=await fetch(url,{...options,redirect:'manual'})
  assert.equal(r.status,expected)
  assert.match(r.headers.get('cache-control')??'',/no-store/)
  return r
}
const code='QA-5',slug='local-qa-5',cat='local-qa-a',twin='local-qa-b'
const create=async(api,type,slug,data)=>{
  const path='/content/'+type
  const {item}=await api(path,'POST',{slug,locale:'zh-TW',data})
  const route=path+'/'+item.id
  const {_rev}=await api(route)
  await api(route+'/publish','POST',{_rev})
  const result=await api(route)
  assert.equal(result.item.status,'published')
  return {route,...result}
}
const lookup=async lang=>(await (await fetchHere('/api/catalogue.json?lang='+lang+'&code='+code)).json())[0]
const item=({code,productId,wpId,selectionVersion})=>({code,productId,wpId,selectionVersion,qty:2})
async function submit(lang,card,expect){
  const data={kind:'products',lang,items:[item(card)],token:'local-test',consent:true,website:'',contact:{
    name:'local synthetic',company:'',email:'synthetic@example.invalid',phone:'00000000',message:'loopback only'}}
  const r=await fetchHere('/api/inquiry-send/',expect,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(data)})
  const answer=await r.json()
  assert.equal(answer.mock,true)
  return answer
}
let route,before,draft,media,oldCard,tags,second
const originalBytes=fs.readFileSync(resolve(root,'public/mix/staff.jpg'))
async function privateFile(stage){
  const rows=[]
  for(const [target,tag] of [[media,null],[variant(media,320,85),tags?.[1]]]){
    for(const opts of [{},{method:'HEAD'},{headers:{Range:'bytes=0-5'}},{headers:{'If-None-Match':tag||tags?.[0]||'*'}}]){
      const response=await fetchHere(target,404,opts)
      assert.equal((await response.arrayBuffer()).byteLength,0)
      rows.push(response.status)
    }
  }
  note(stage,{anonymous:rows})
}
async function publishedFile(){
  const file=await fetchHere(media),thumb=await fetchHere(variant(media,320,85))
  assert.equal(sha(Buffer.from(await file.arrayBuffer())),sha(originalBytes))
  const small=Buffer.from(await thumb.arrayBuffer())
  assert.match(thumb.headers.get('content-type'),/image\/webp/)
  tags=[file.headers.get('etag'),thumb.headers.get('etag')]
  assert(tags[1])
  await fetchHere(variant(media,320,85),304,{headers:{'If-None-Match':tags[1]}})
  return {originalSHA256:sha(originalBytes),thumbBytes:small.length,conditional:304}
}
async function browser(){
  const {browser,page}=await localBrowser(origin)
  const errors=[]
  page.setDefaultTimeout(40000)
  page.on('pageerror',e=>errors.push(e.name))
  await page.emulateMedia({reducedMotion:'reduce'})
  try {
    const rows=[]
    for(const [lang,prefix,width] of [['zh','',1440],['en','/en',390]]){
      await page.setViewportSize({width,height:width===390?844:900})
      const path=prefix+'/products/'+cat+'/'
      const peer=(prefix?'':'/en')+'/products/'+cat+'/'
      const ambiguous=prefix+'/products/?category=nervous&subgroup='+encodeURIComponent(lang==='zh'?'同名測試':'Same sample')
      await fetchHere(ambiguous,404)
      await page.goto(path)
      const ready=async()=>{
        await page.waitForFunction(()=>window.ChiaCatalog&&document.querySelector('#query')?.oninput)
        await page.evaluate(()=>document.fonts.ready)
      }
      await ready()
      const read=async()=>page.evaluate(()=>({
        codes:[...document.querySelectorAll('#results article')].map(e=>e.dataset.code),slug:document.querySelector('#subgroup').value,
        option:document.querySelector('#subgroup option:checked')?.textContent,canonical:document.querySelector('link[rel=canonical]').href,
        og:document.querySelector('meta[property="og:url"]').content,
        alternates:[...document.querySelectorAll('link[hreflang]')].map(e=>e.href),
        excess:document.documentElement.scrollWidth-innerWidth,robots:document.querySelector('meta[name=robots]').content
      }))
      const start=await read()
      assert.deepEqual(start.codes,[code])
      assert(start.slug===cat&&start.option.includes(cat))
      assert(start.og===origin+path&&start.canonical===start.og&&start.alternates.includes(origin+peer))
      assert(start.excess<=1&&start.robots.includes('noindex'))
      await page.reload()
      await ready()
      assert.deepEqual(await read(),start)
      const choose=async slug=>{
        if(lang==='en')await page.locator('#subgroup').selectOption(slug)
        else await page.locator('#categories [data-subgroup="'+slug+'"]').click()
      }
      await choose(twin)
      const switched=await read()
      assert.equal(switched.slug,twin)
      assert.deepEqual(switched.codes,[])
      assert.equal(switched.canonical,origin+prefix+'/products/'+twin+'/')
      await choose(cat)
      assert.deepEqual((await read()).codes,[code])
      await page.locator('#results img').first().evaluate(img=>img.decode())
      await page.screenshot({path:stem+'-'+lang+'.jpg',type:'jpeg',quality:86,animations:'disabled'})
      rows.push({lang,width,ambiguous:404,slug:start.slug,option:start.option,canonical:start.canonical,peer:true,reloaded:true,excess:start.excess,counts:[1,0,1]})
    }
    assert.deepEqual(errors,[])
    note('Chrome same-name siblings',{chrome:browser.version(),rows})
  }finally{await browser.close()}
}
async function stage(api){
  const parent=(await api('/content/product_categories/nervous')).item.translationGroup
  const def={title_zh:'同名測試',title_en:'Same sample',parent:[parent]}
  const a=await create(api,'product_categories',cat,def)
  second=await create(api,'product_categories',twin,def)
  const props={title_zh:'本機測試甲',title_en:'Local sample A',english_enabled:true,code,categories:[second.item.translationGroup],related:[]}
  before=await create(api,'products',slug,props)
  route=before.route
  oldCard=await lookup('en')
  assert.equal(oldCard.code,code)
  assert((await submit('en',oldCard,200)).success)
  const form=new FormData()
  form.set('file',new Blob([originalBytes],{type:'image/jpeg'}),'local-qa-5.jpg')
  form.set('deduplicate','false')
  const {item:uploaded}=await api('/media','POST',form)
  const {id,url,width,height,filename}=uploaded
  assert(uploaded.status==='ready'&&url)
  media=url
  await privateFile('upload')
  const data={title_zh:'本機測試乙',title_en:'Local sample B',photo:{provider:'local',id,url,width,height,filename},
    categories:[a.item.translationGroup],related:[]}
  draft=await api(route,'PUT',{_rev:before._rev,data})
  assert(draft.item.draftRevisionId&&draft.item.draftRevisionId!==before.item.liveRevisionId)
  assert.equal((await lookup('en')).selectionVersion,oldCard.selectionVersion)
  await privateFile('draft')
  const denials=[await status(api,'/media/'+id,'DELETE'),await status(api,route+'/publish','POST',{}),await status(api,route+'/publish','POST',{_rev:before._rev})]
  assert.deepEqual(denials.map(x=>x[0]),[409,428,409])
  assert.equal((await api(route))._rev,draft._rev)
  note('stale, missing and in-use writes blocked',{denials})
  const failure=await status(api,route+'/publish','POST',{_rev:draft._rev})
  assert.deepEqual(failure,[500,'REFERENCE_RELEASE_UNKNOWN'])
  const after=await api(route)
  assert.equal(after.item.liveRevisionId,draft.item.draftRevisionId)
  assert.equal(after.item.draftRevisionId,null)
  const cards=[]
  for(const lang of ['zh','en']){
    const card=await lookup(lang)
    assert(card.selectionVersion!==oldCard.selectionVersion&&card.photo===media)
    const detail=await (await fetchHere((lang==='en'?'/en':'')+'/drug/'+slug+'/')).text()
    assert(detail.includes(lang==='zh'?data.title_zh:data.title_en))
    cards.push(lang)
  }
  assert.equal((await submit('en',oldCard,422)).code,'stale')
  const fresh=await submit('en',await lookup('en'),200)
  assert(fresh.success)
  const other=await status(api,second.route,'PUT',{_rev:second._rev,data:{rank:8}})
  assert.deepEqual(other,[409,'REFERENCE_BUSY'])
  note('zero-row release',{failure,approvedIsLive:true,draftCleared:true,cards,inquiry:[200,422,200],unrelatedWrite:other,media:await publishedFile()})
  await browser()
}
async function reopen(api){
  const now=await api(route)
  assert.equal(now.item.liveRevisionId,draft.item.draftRevisionId)
  assert.equal(now.item.draftRevisionId,null)
  const old=await status(api,route+'/publish','POST',{_rev:before._rev})
  assert.equal(old[0],409)
  const proof=await publishedFile()
  await api(route+'/unpublish','POST',{_rev:now._rev})
  assert.equal(await lookup('en'),undefined)
  await privateFile('withdrawn after recovery')
  const other=await api(second.route)
  const edit=await api(second.route,'PUT',{_rev:other._rev,data:{rank:8}})
  await api(second.route+'/discard-draft','POST',{_rev:edit._rev})
  assert.equal((await api(second.route)).item.liveRevisionId,other.item.liveRevisionId)
  note('isolated recovery',{old,proof,unpublished:true,writeAndDiscard:true})
}
try{
  note('baseline',{live:diagnose(p.id).live,original})
  offline(p,db=>db.exec("CREATE TRIGGER ind_release BEFORE DELETE ON chia_reference_write WHEN EXISTS(SELECT 1 FROM ec_products WHERE slug='local-qa-5' AND title_en='Local sample B' AND status='published') BEGIN SELECT RAISE(IGNORE); END"),false)
  try{await serve(p,stage)}
  finally{offline(p,db=>db.exec('DROP TRIGGER ind_release'),false)}
  const state=diagnose(p.id)
  assert(state.held===1&&state.operation==='publish'&&state.pointers.live===draft.item.draftRevisionId)
  const inputs=[p.id,state.digest,'published',before.item.liveRevisionId,draft.item.draftRevisionId,'--frozen-and-reviewed']
  for(const [n,bad] of [[2,'pending'],[3,second.item.liveRevisionId],[1,'0'.repeat(64)],[5,'']])await assert.rejects(recover(...inputs.with(n,bad)))
  const result=await recover(...inputs)
  assert(result.sourcePreserved&&!result.sessionStoreCopied)
  note('new target',{held:state.held,invalidDecisionsRejected:4,id:result.target.id,verified:result.verified,sessionStoreCopied:result.sessionStoreCopied,dataSHA256:result.dataSHA256})
  await serve(result.target,reopen)
  assert.equal(diagnose(p.id).digest,state.digest)
  assert.equal(diagnose(result.target.id).held,0)
  assert.equal(offline(p,catalogDigest),original)
  assert.equal(offline(result.target,catalogDigest),original)
  note('original product rows unchanged',{sourceHeld:1,targetHeld:0})
  report.complete=true
} catch(e){
  console.error('Stopped',e.name,e.code,e.status,e.stack?.split('\n').find(l=>l.includes('at ')&&l.includes('.mjs:'))?.match(/[\w-]+\.mjs:\d+/)?.[0])
  process.exitCode=1
}finally{
  report.end=new Date()
  report.sameVersion=JSON.stringify(fingerprint(root))===JSON.stringify(report.files)
  save()
  console.log(p.id,report.complete)
}
