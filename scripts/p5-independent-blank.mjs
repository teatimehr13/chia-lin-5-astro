// Use the exact checked prebuilt bundles. All workers are local. No external
// network, account, CLI, site, DNS, deployment or permission to send.
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {randomBytes} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {root} from './runtime.mjs'
import {emptyFour} from './four-lab.mjs'
import {recheck} from './p5-cloud-check.mjs'
import {checkInit,startupSQL} from './p5-init.mjs'
assert.equal(process.argv.length,2)
const origin='https://preview.example.invalid'
const port=4786
const evidence=resolve(root,'evidence/5')
const json=path=>JSON.parse(readFileSync(path))
const ddl=checkInit()
const bundles={}
for(const key of ['bootstrap','free','paid']){
  const info=json(resolve(evidence,'cloud-'+key+'.json'))
  assert(info.id&&info.phase===(key==='bootstrap'?'bootstrap':'private'))
  assert.equal(info.plan,key==='paid'?'paid':'free')
  assert(info.ingress==='none'&&!info.workersDev&&!info.previewUrls&&!info.deployAuthorized)
  assert.equal(info.transport,'off')
  assert.equal(info.email,'off')
  assert.deepEqual(info.init,ddl)
  const checked=recheck(root,info.id)
  assert.equal(checked.outputSHA256,info.outputSHA256)
  const base=resolve(root,'.local',info.id)
  const data=json(resolve(base,'manifest.json'))
  assert.equal(data.origin,origin)
  assert.equal(readFileSync(resolve(base,'after-setup.sql'),'utf8'),startupSQL)
  const dir=resolve(base,'prebuilt/.cloudflare/output/v1/workers/default')
  const config=json(resolve(dir,'worker.config.json'))
  assert.equal(config.name,'chia-lin-trial-dry')
  assert.equal(config.limits?.cpuMs,key==='paid'?200:undefined)
  const prefix='workers/default/bundle/'
  const entry=prefix+config.manifest.mainModule
  const modules=[entry,...Object.keys(data.manifest).filter(n=>n.startsWith(prefix)&&n!==entry)].map(name=>({type:'ESModule',path:resolve(dir,'bundle',name.slice(prefix.length))}))
  bundles[key]={config,info,modules,dir}
}
const p=emptyFour(port)
const state=resolve(p.dir,'.local/db',p.id,'v3')
const report={start:new Date(),copy:p.id,port,origin,node:process.version,network:'blocked',outside:0,complete:false,steps:[],profiles:{}}
const filename=resolve(evidence,'independent-blank-'+p.id+'.json')
const save=()=>writeFileSync(filename,JSON.stringify(report,null,2)+'\n')
const secret=randomBytes(32).toString('hex')
const setup={'X-Chia-Setup':secret}
let browser,page,active,mf,account
const cookies=new Map()
async function request(route,method='GET',payload,expected=200,extra={}){
  const req={method,headers:{origin,'X-EmDash-Request':'1',cookie:[...cookies.values()].join('; '),...extra},redirect:'manual'}
  if(payload){req.body=JSON.stringify(payload);req.headers['content-type']='application/json'}
  const res=await mf.dispatchFetch(origin+'/_emdash/api'+route,req)
  for(const cookie of res.headers.getSetCookie())cookies.set(cookie.split('=')[0],cookie.split(';')[0])
  const response=await res.json().catch(()=>null)
  const status=res.status
  const code=response?.error?.code
  const safe=typeof code==='string'&&/^[A-Z_]+$/.test(code)?code:undefined
  const step={active,method,route:route.replace(/[0-9A-HJKMNP-TV-Z]{26}/g,':id'),status,code:safe}
  report.steps.push(step)
  save()
  console.log(active,method,step.route,status,safe??'')
  assert([expected].flat().includes(status))
  assert.match(res.headers.get('cache-control')||'',/no-store/)
  assert.match(res.headers.get('x-robots-tag')||'',/noindex/)
  if(status<300)assert(response.success)
  return response?.data
}
const login=async()=>{
  const {options}=await request('/auth/passkey/options','POST',{})
  const credential=await page.evaluate(async o=>(await navigator.credentials.get({publicKey:PublicKeyCredential.parseRequestOptionsFromJSON(o)})).toJSON(),options)
  const {user}=await request('/auth/passkey/verify','POST',{credential})
  assert(user.id===account&&user.role===50)
}
async function run(mode,fn){
  active=mode
  const {dir,info,config,modules}=bundles[mode]
  report.profiles[mode]={id:info.id,sha:info.outputSHA256,source:info.sourceSHA256}
  const deny=()=>{report.outside++;return new Response(null,{status:403})}
  const bindings=mode==='bootstrap'?{CHIA_SETUP_SECRET:secret,CHIA_SETUP_UNTIL:new Date(Date.now()+600000).toISOString()}:{}
  assert.deepEqual(Object.keys(config.env).sort(),['DB','SESSION','MEDIA','ASSETS','IMAGES',...Object.keys(bindings)].sort())
  mf=new Miniflare(convertV4MiniflareOptions({
    host:'127.0.0.1',port,cf:false,telemetry:{enabled:false},resourcePersistencePath:state,
    workers:[
      {name:'gate',modules:true,serviceBindings:{SITE:'site'},outboundService:deny,
        script:"export default {fetch(r,e){const req=new Request(r);req.headers.set('Host',new URL(r.url).host);return e.SITE.fetch(req)}}"},
      {name:'site',modulesRoot:resolve(dir,'bundle'),modules,compatibilityDate:config.compatibilityDate,
        compatibilityFlags:config.compatibilityFlags,bindings,d1Databases:{DB:'independent-local'},r2Buckets:{MEDIA:'independent-local'},
        kvNamespaces:{SESSION:'empty-'+mode},outboundService:deny}
    ]
  }))
  try{await fn(await mf.getD1Database('DB','site'))}
  finally{await mf.dispose();mf=undefined}
}
const n=(db,table)=>db.prepare('SELECT COUNT(*) AS n FROM '+table).first('n')
const publicRead=async code=>{
  const results=[]
  for(const path of ['/index.json','/en/index.json']){
    const r=await mf.dispatchFetch(origin+path,{redirect:'manual'})
    assert.equal(r.status,200)
    assert.match(r.headers.get('x-robots-tag')??'',/noindex/)
    const rows=await r.json()
    assert.equal(rows.length,1)
    assert.equal(rows[0].code,code)
    results.push(rows.length)
  }
  const response=await mf.dispatchFetch(origin+'/api/inquiry-send/',{method:'POST',headers:{origin,'content-type':'application/json'},body:'{}'})
  assert.equal(response.status,503)
  assert.equal((await response.json()).code,'closed')
  return {visible:results,send:response.status}
}
let approved,path
try{
  save()
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking']})
  report.chrome=browser.version()
  const ctx=await browser.newContext({serviceWorkers:'block'})
  await ctx.route('**/*',r=>r.request().url()===origin+'/'?r.fulfill({status:200,contentType:'text/html',body:'<!doctype html><title>Local ceremony</title>'}):r.abort())
  page=await ctx.newPage()
  await page.goto(origin)
  assert(await page.evaluate(()=>isSecureContext))
  const cdp=await ctx.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}})
  await run('bootstrap',async db=>{
    const empty=await db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'").first('n')
    assert.equal(empty,0)
    await request('/setup/status','GET',undefined,403)
    assert((await request('/setup/status','GET',undefined,200,setup)).needsSetup)
    assert((await request('/setup','POST',{title:'Isolated QA',includeContent:false},200,setup)).seedComplete)
    const {options}=await request('/setup/admin','POST',{email:'qa@example.invalid',name:'Local Test'},200,setup)
    assert.equal(options.rp.id,new URL(origin).hostname)
    const credential=await page.evaluate(async o=>(await navigator.credentials.create({publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(o)})).toJSON(),options)
    const {user}=await request('/setup/admin/verify','POST',{credential},200,setup)
    account=user.id
    assert.equal(user.role,50)
    assert.equal((await request('/auth/me')).id,account)
    const tables=['_emdash_collections','_emdash_fields','users','credentials','media','revisions','ec_products']
    const totals={}
    for(const table of tables)totals[table]=await n(db,table)
    assert.deepEqual(Object.values(totals),[7,82,1,1,0,0,0])
    report.bootstrap={empty,totals}
  })
  await run('free',async db=>{
    await request('/auth/me','GET',undefined,401)
    await request('/setup/status','GET',undefined,403,setup)
    await request('/auth/dev-bypass','GET',undefined,403)
    const sql=startupSQL.replace(/^--.*$/gm,'').split(';').map(q=>q.trim()).filter(Boolean)
    assert.equal(sql.length,7)
    const done=await db.batch(sql.map(s=>db.prepare(s)))
    assert(done.every(x=>x.success))
    await login()
    const payload={slug:'local-sample',locale:'zh-TW',data:{code:'QA-ONLY',title_zh:'離線測試',title_en:'Local sample',english_enabled:true,categories:[],related:[]}}
    const {item}=await request('/content/products','POST',payload,[200,201])
    path='/content/products/'+item.id
    const {_rev}=await request(path)
    await request(path+'/publish','POST',{_rev})
    const current=await request(path)
    approved=current.item.liveRevisionId
    assert(approved)
    report.privateFree={ddl:done.length,...await publicRead('QA-ONLY')}
  })
  await run('paid',async db=>{
    await request('/auth/me','GET',undefined,401)
    await request('/setup/status','GET',undefined,403,setup)
    await login()
    const live=await request(path)
    assert.equal(live.item.liveRevisionId,approved)
    const draft=await request(path,'PUT',{_rev:live._rev,data:{rank:3}})
    await request(path+'/publish','POST',{_rev:live._rev},409)
    await request(path+'/discard-draft','POST',{_rev:draft._rev})
    assert.equal((await request(path)).item.liveRevisionId,approved)
    assert.equal(await n(db,'chia_reference_write'),0)
    report.privatePaid={retainedApproval:true,...await publicRead('QA-ONLY')}
    await request('/auth/logout','POST',{})
  })
  assert.equal(report.outside,0)
  assert.equal(new Set(Object.values(report.profiles).map(v=>v.source)).size,1)
  report.complete=true
}catch(e){
  const line=e.stack?.split('\n').find(s=>s.includes('at ')&&s.includes('p5-independent-blank.mjs'))?.match(/blank.mjs:\d+/)?.[0]
  console.error('Stopped',e.name,e.code,line)
  process.exitCode=1
}finally{
  await browser?.close()
  report.end=new Date()
  save()
  console.log(p.id,report.complete)
}
