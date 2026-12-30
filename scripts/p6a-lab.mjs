// One-off offline rehearsal. No deploy path. A browser's HTTPS ceremony is intercepted locally.
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {chromium} from 'playwright'
import {randomBytes,createHash} from 'node:crypto'
import {readFileSync as read, mkdtempSync, writeFileSync} from 'node:fs'
import {join,resolve,basename} from 'node:path'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {variant} from '../src/images/pictures.ts'
import {startupSQL} from './p5-init.mjs'
import {recheck} from './p5-cloud-check.mjs'
import {fixture, privacyCheck} from './p6a-build.mjs'
import {seedPlan,preflightSql,verifySql,expectedTotals} from './p6a-data.mjs'

const root=resolve(import.meta.dirname,'..'), local=join(root,'.local')
const sha=b=>createHash('sha256').update(b).digest('hex')
const json=f=>JSON.parse(read(f))
const random=()=>randomBytes(32).toString('hex')
const count=async(db,t)=>db.prepare('SELECT COUNT(*) AS n FROM '+t).first('n')
const batch=(db,sql)=>db.batch(sql.map(s=>db.prepare(s)))
const totals=r=>({queries:r.length,read:r.reduce((a,x)=>a+x.meta.rows_read,0),written:r.reduce((a,x)=>a+x.meta.rows_written,0)})
const origin='https://chia-lin-trial-p6a.offline6a.workers.dev'
const auditWrapper=()=>read(join(root,'scripts/p6a-local-meter.mjs'),'utf8')

export async function rehearsal(id,{meter=false,port=4858,more}={}){
  assert.match(id,/^p6a-[a-zA-Z0-9]{6}$/)
  assert([4858,4859,4876,4877].includes(port))
  const trial=json(join(local,id,'trial.json'))
  assert(trial.offline&&trial.origin===origin&&trial.base===id)
  const base=join(local,id,'chia-lin-5-astro'),state=mkdtempSync(join(local,'p6a-lab-'))
  const setup=random(), key=random()
  const report={start:new Date(),trial:id,state:basename(state),meter,scope:'Local Miniflare. Intercepted browser, virtual passkey. No edge CPU or TLS.',outside:0,
    hashes:{},steps:[],complete:false,source:sha(read(import.meta.filename)),seedSource:sha(read(join(root,'scripts/p6a-data.mjs')))}
  if(meter)report.meterSHA256=sha(auditWrapper())
  const cookies=new Map()
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']})
  report.browser=browser.version()
  const ctx=await browser.newContext({serviceWorkers:'block'})
  await ctx.route('**/*',route=>route.request().url()===origin+'/'?
    route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><title>Local passkey ceremony</title>'}):route.abort())
  const page=await ctx.newPage()
  await page.goto(origin)
  assert(await page.evaluate(()=>isSecureContext))
  const cdp=await ctx.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}})
  const deny=()=>{report.outside++;return new Response(null,{status:403})}
  let uid
  async function run(phase,fn){
    const info=trial.reports[phase]
    const folder=join(base,'.local',info.id),dir=join(folder,'prebuilt/.cloudflare/output/v1')
    const reverified=recheck(base,info.id)
    assert.equal(reverified.outputSHA256,info.outputSHA256)
    assert.deepEqual(privacyCheck(base,info.id),info.privacy)
    report.hashes[phase]=info.outputSHA256
    const config=json(join(dir,'workers/default/worker.config.json'))
    const {manifest}=json(join(folder,'manifest.json'))
    const prefix='workers/default/bundle/', entry=prefix+config.manifest.mainModule
    const modules=[entry,...Object.keys(manifest).filter(x=>x.startsWith(prefix)&&x!==entry)].map(f=>({type:'ESModule',path:join(dir,f)}))
    if(meter)modules.unshift({type:'ESModule',path:join(dir,prefix,'offline-only.mjs'),contents:auditWrapper()})
    const bindings=phase==='bootstrap'?{CHIA_SETUP_SECRET:setup,CHIA_SETUP_UNTIL:new Date(Date.now()+600000).toISOString()}:
      {INQUIRY_MODE:config.env.INQUIRY_MODE.value,INQUIRY_ORIGIN:config.env.INQUIRY_ORIGIN.value,INQUIRY_HASH_KEY:key}
    const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port,cf:false,telemetry:{enabled:false},resourcePersistencePath:state,
      workers:[
        {name:'gate',modules:true,serviceBindings:{SITE:'site'},outboundService:deny,
          script:"export default {fetch(r,e){const req=new Request(r);req.headers.set('Host',new URL(r.url).host);return e.SITE.fetch(req)}}"},
        {name:'site',modulesRoot:join(dir,prefix),modules,compatibilityDate:config.compatibilityDate,
          compatibilityFlags:config.compatibilityFlags,bindings,d1Databases:{DB:'test'},r2Buckets:{MEDIA:'test'},
          images:{binding:'IMAGES'},kvNamespaces:{SESSION:'empty-'+phase},outboundService:deny}
      ]}))
    async function request(label,path,{status=200,method='GET',body,admin=false,headers={}}={}){
      assert(path.startsWith('/')&&new URL(path,origin).origin===origin)
      const opts={method,redirect:'manual',headers:{origin,...(admin?{'X-EmDash-Request':'1',cookie:[...cookies.values()].join('; ')}:{}),...headers}}
      if(body instanceof FormData){
        const upload=new Request(origin+path,{method,body})
        opts.headers['content-type']=upload.headers.get('content-type')
        opts.body=Buffer.from(await upload.arrayBuffer())
      }
      else if(body){opts.body=JSON.stringify(body);opts.headers['content-type']='application/json'}
      const start=performance.now()
      const res=await mf.dispatchFetch(origin+path,opts)
      if(admin)for(const c of res.headers.getSetCookie())cookies.set(c.split('=')[0],c.split(';')[0])
      const bytes=Buffer.from(await res.arrayBuffer())
      const step={phase,label,status:res.status,ms:+(performance.now()-start).toFixed(2),bytes:bytes.length}
      if(meter){
        step.d1=JSON.parse(res.headers.get('x-lab-d1'))
        step.operations=JSON.parse(res.headers.get('x-lab-storage'))
        assert(step.d1&&step.operations)
      }
      report.steps.push(step)
      if(![status].flat().includes(res.status))throw Error(label+' unexpected '+res.status)
      assert.match(res.headers.get('x-robots-tag')??'',/noindex/)
      if(admin||path.startsWith('/api/')||path.startsWith('/_image')||!res.ok)assert.match(res.headers.get('cache-control')??'',/no-store/)
      return {bytes,headers:res.headers,json:()=>JSON.parse(bytes)}
    }
    const api=async(path,method='GET',body,status=200,headers={})=>{
      const label=method+' '+path.replace(/[0-9A-HJKMNP-TV-Z]{26}/g,':id')
      const r=await request(label,'/_emdash/api'+path,{method,body,status,admin:true,headers})
      const response=r.json()
      if([status].flat()[0]<300)assert(response.success,label)
      return response.data
    }
    const login=async()=>{
      const {options}=await api('/auth/passkey/options','POST',{})
      const credential=await page.evaluate(async o=>(await navigator.credentials.get({publicKey:PublicKeyCredential.parseRequestOptionsFromJSON(o)})).toJSON(),options)
      const {user}=await api('/auth/passkey/verify','POST',{credential})
      assert(user.id===uid&&user.role===50)
    }
    try{
      await fn({db:await mf.getD1Database('DB','site'),mf,origin,request,api,login,browser,ctx,cdp,page,dir,manifest,cookies,report})
    }finally{await mf.dispose()}
  }
  try{
    await run('bootstrap',async({db,api,request})=>{
      const strict=!['p6a-giefQS','p6a-psc5wg'].includes(id)
      if(strict){
        for(const path of ['/','/products/','/index.json','/_emdash/api/auth/me','/_emdash/api/media/file/example.png','/api/catalogue.json?lang=zh']){
          await request('closed before setup',path,{status:403})
        }
        report.restrictedBeforeSetup=true
      }
      assert.equal(await count(db,"sqlite_schema WHERE name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'"),0)
      await api('/setup/status','GET',undefined,403)
      const header={'X-Chia-Setup':setup}
      assert((await api('/setup/status','GET',undefined,200,header)).needsSetup)
      assert((await api('/setup','POST',{title:'Test catalogue',includeContent:false},200,header)).seedComplete)
      const {options}=await api('/setup/admin','POST',{email:'test-admin@example.invalid',name:'Local trial'},200,header)
      assert.equal(options.rp.id,new URL(origin).hostname)
      const credential=await page.evaluate(async o=>(await navigator.credentials.create({publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(o)})).toJSON(),options)
      const {user}=await api('/setup/admin/verify','POST',{credential},200,header)
      uid=user.id
      assert.equal(user.role,50)
      if(strict)await api('/auth/me','GET',undefined,403)
      else assert.equal((await api('/auth/me')).id,uid)
      const tables=['_emdash_collections','_emdash_fields','users','credentials','media','revisions','ec_products']
      report.empty=Object.fromEntries(await Promise.all(tables.map(async t=>[t,await count(db,t)])))
      assert.deepEqual(Object.values(report.empty),[7,82,1,1,0,0,0])
    })
    await run('private',async context=>{
      const {db,mf,request,api,login}=context
      await api('/auth/me','GET',undefined,401)
      await api('/setup/status','GET',undefined,403,{'X-Chia-Setup':setup})
      await api('/auth/dev-bypass','GET',undefined,403)
      const statements=startupSQL.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean)
      for(let i=0;i<2;i++){
        const ddl=await batch(db,statements)
        assert(ddl.length===7&&ddl.every(r=>r.success))
      }
      await login()
      assert.equal((await api('/auth/me')).id,uid)
      const upload=async name=>{
        const bytes=await fixture(name)
        const form=new FormData()
        form.set('file',new Blob([bytes],{type:'image/jpeg'}),name)
        form.set('deduplicate','false')
        const {item}=await api('/media','POST',form,[200,201])
        assert(item.status==='ready'&&item.url&&item.width>0)
        await request('unpublished file',item.url,{status:404})
        await request('unpublished thumb',variant(item.url,320,85),{status:404})
        const {storage_key}=await db.prepare('SELECT storage_key FROM media WHERE id=?').bind(item.id).first()
        const bucket=await mf.getR2Bucket('MEDIA','site')
        const blob=await bucket.get(storage_key)
        assert(blob)
        assert.equal(sha(Buffer.from(await blob.arrayBuffer())),sha(bytes))
        return {item,bytes}
      }
      const first=await upload('trial-swatch.jpg')
      const opts={mediaId:first.item.id}
      assert.equal(await db.prepare(preflightSql(opts)).first('ready'),1)
      const result=await batch(db,seedPlan(opts))
      assert(result.every(r=>r.success))
      report.seed=totals(result)
      report.live=await db.prepare(verifySql).first()
      assert.deepEqual(report.live,expectedTotals(opts))
      assert.equal(await db.prepare(preflightSql(opts)).first('ready'),0)
      await journey({...context,first,upload})
      if(more)await more(context)
      await api('/auth/logout','POST',{})
      await api('/auth/me','GET',undefined,401)
    })
    assert.equal(report.outside,0)
    report.complete=true
    return report
  }finally{
    report.end=new Date()
    await browser.close()
    const file=join(root,'evidence/6a',basename(state)+'.json')
    writeFileSync(file,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
    console.log('Local run',basename(state),report.complete,report.steps.length,report.steps.at(-1)?.label,report.steps.at(-1)?.status)
  }
}

async function journey({api,db,request,report,first,upload}){
  const photo=async({item,bytes})=>{
    const file=await request('published original',item.url)
    assert.equal(sha(file.bytes),sha(bytes))
    const url=variant(item.url,320,85)
    const thumb=await request('published thumbnail',url)
    const meta=await sharp(thumb.bytes).metadata()
    assert.equal(meta.format,'webp')
    assert.equal(meta.width,320)
    assert.match(thumb.headers.get('content-type')??'',/image\/webp/)
    const etag=thumb.headers.get('etag')
    assert(etag)
    await request('thumbnail revalidate',url,{status:304,headers:{'if-none-match':etag}})
    return {tag:etag,info:{bytes:bytes.length,thumbnail:thumb.bytes.length,width:meta.width,format:meta.format}}
  }
  report.images=[(await photo(first)).info]
  const pick=async(code,lang='zh')=>(await request('lookup '+lang,'/api/catalogue.json?lang='+lang+'&code='+code)).json()[0]
  const send=async(lang,card,status=200)=>{
    const identity=card?{code:card.code,productId:card.productId,wpId:card.wpId,selectionVersion:card.selectionVersion,qty:2}:null
    const items=card?[identity]:[]
    const preview={lang,items,nonce:'local',consent:true,website:''}
    const p=await request('preview '+lang,'/api/inquiry/',{method:'POST',body:preview,status})
    if(status===200)assert.equal(p.json().data.length,items.length)
    const kind=card?'products':'contact'
    const contact={name:'Synthetic',email:kind+'@example.invalid',company:'Test',phone:'00000000',message:'Trial'}
    const body={kind,contact,items,lang,consent:true,website:'',token:'local-test'}
    const r=await request('mock '+kind+' '+lang,'/api/inquiry-send/',{method:'POST',body,status})
    const j=r.json()
    assert(j.mock)
    if(status===200)assert(j.success&&j.receipt&&j.code==='accepted')
    return j.receipt
  }
  for(const path of ['/','/products/','/products/?q=001','/drug/trial-product-001/','/contact/'])await request(path,path)
  const selected=await pick('TRIAL-001')
  const receipt=await send('zh',selected)
  assert.equal(receipt,await send('zh',selected))
  await send('en',await pick('TRIAL-001','en'))
  await send('zh')
  await send('en')
  report.accepted=await count(db,"chia_inquiry WHERE email='accepted' AND line='accepted'")
  assert.equal(report.accepted,4)
  await request('cross-origin mock','/api/inquiry-send/',{method:'POST',headers:{origin:'https://example.invalid'},body:{},status:403})
  await request('cross-origin preview','/api/inquiry/',{method:'POST',headers:{origin:'https://example.invalid'},body:{},status:403})
  const extra=await upload('only-draft.jpg')
  const {id,url,width,height,filename}=extra.item
  const code='SAMPLE-EDIT'
  const data={code,title_zh:'樣品甲',title_en:'Trial A',english_enabled:true,categories:[],related:[]}
  const {item}=await api('/content/products','POST',{slug:'trial-edit',locale:'zh-TW',data},[200,201])
  const route='/content/products/'+item.id
  const { _rev }=await api(route)
  await api(route+'/publish','POST',{_rev})
  const old=await pick(code)
  const live=await api(route)
  const changes={title_zh:'樣品乙',title_en:'Trial B',photo:{provider:'local',id,url,width,height,filename}}
  const draft=await api(route,'PUT',{_rev:live._rev,data:changes})
  assert(draft.item.draftRevisionId)
  await api(route+'/publish','POST',{_rev:live._rev},409)
  await request('draft image',url,{status:404})
  assert.equal((await pick(code)).selectionVersion,old.selectionVersion)
  await api(route+'/publish','POST',{_rev:draft._rev})
  const now=await api(route)
  for(const lang of ['zh','en']){
    const updated=await pick(code,lang)
    assert.equal(updated.photo,url)
    assert.notEqual(updated.selectionVersion,old.selectionVersion)
    assert.equal(updated.title,changes['title_'+lang])
  }
  await send('zh',old,422)
  const media=await photo(extra)
  report.images.push(media.info)
  await api(route+'/unpublish','POST',{_rev:now._rev})
  for(const lang of ['zh','en'])assert.equal(await pick(code,lang),undefined)
  for(const path of [url,variant(url,320,85)])for(const headers of [{},{'if-none-match':media.tag},{Range:'bytes=0-4'}])
    await request('withdrawn object',path,{status:404,headers})
  assert.equal(await count(db,'chia_reference_write'),0)
  assert.equal(await count(db,'chia_inquiry'),4)
  report.withdrawn=true
}
if(import.meta.main){
  const [id,mode,...rest]=process.argv.slice(2)
  assert(!rest.length&&(!mode||mode==='--meter'))
  try{await rehearsal(id,{meter:!!mode})}
  catch(e){
    console.error('Stopped',e.name,e.code,e.stack?.match(/p6a-lab\.mjs:\d+:\d+/)?.[0],e.message.match(/^.{1,54} unexpected \d+$/)?.[0]??'')
    process.exitCode=1
  }
}
