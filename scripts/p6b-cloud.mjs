// Private Phase 6B only. A new OS process with a clean cf environment is used for each action.
// No general-purpose HTTP, API URL, file upload or unscoped deployment arguments.
import assert from 'node:assert/strict'
import {resolve,join} from 'node:path'
import {existsSync,readFileSync,writeFileSync,realpathSync,readdirSync,mkdirSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {isolatedEnv,verifiedProject} from './p6a-account.mjs'
import {createHash,randomBytes} from 'node:crypto'

import {request} from 'node:https'

const root=resolve(import.meta.dirname,'..')
const cwd=join(root,'.local/p6a-auth/empty')
const dir=join(root,'.local/p6b-control')
const out=join(root,'evidence/6b')
const mode=process.argv[2],site='studio-blog-p6b'
const sub='henry-web-studio'
const host=site+'.'+sub+'.workers.dev', origin='https://'+host
const api='https://api.cloudflare.com/client/v4'
const proof={at:new Date().toISOString(),mode,site,steps:[],complete:false}
let step='input'
const record=(name,value=true)=>proof.steps.push({name,value})
const save=(path,data)=>writeFileSync(path,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600})
const read=path=>{assert.equal(realpathSync.native(path),path);return JSON.parse(readFileSync(path,'utf8'))}
const idOk=id=>typeof id==='string'&&/^[a-f0-9-]{32,36}$/.test(id)
const sha=data=>createHash('sha256').update(data).digest('hex')
const filename=key=>join(dir,site+'-'+key+'.json')
const expect=(condition,label)=>{step=label;assert(condition)}
const actions=['check','shell','access','canary','probe','bindings','deploy','live','close','audit']
const gateSource=`export default {
 async fetch(req,env,ctx){
  const headers={"Cache-Control":"private, no-store","X-Robots-Tag":"noindex, nofollow","Content-Type":"text/plain; charset=utf-8","Content-Security-Policy":"default-src 'none'"}
  if(req.method==="GET" && new URL(req.url).pathname==="/" && ctx.access?.aud){
    const user=await ctx.access.getIdentity()
    if(user?.email)return new Response("6B · Access verified · Private test gate", {headers})
  }
  return new Response(null,{status:403,headers})
 }
}`
// Permit only an exact redirect stub. An arbitrary 302 HTML document is a failure.
export function redirectStub(body,where){
  if(typeof where!=='string'||!where.startsWith('https://')||/[<>"'\s]/.test(where))return false
  const t=body.trim().replaceAll('\r\n','\n')
  const stock='<html>\n<head><title>302 Found</title></head>\n<body>\n<center><h1>302 Found</h1></center>\n<hr><center>cloudflare</center>\n</body>\n</html>'
  if(t===stock)return true
  return [where,where.replaceAll('&','&amp;')].some(u=>t==='<a href="'+u+'">Found</a>.')
}
async function anonymous(url,opts){
  return new Promise((resolve,reject)=>{
    const r=request(url,opts,res=>{
      const finish=(hasBody,error,shape)=>resolve({headers:res.headersDistinct,status:res.statusCode,hasBody,error,shape})
      if(res.statusCode===403){
        const chunks=[]
        let count=0
        res.on('data',b=>{count+=b.length;if(count>32768){finish(true,'large');res.destroy()}else chunks.push(b)})
        res.once('end',()=>{
          const body=Buffer.concat(chunks).toString('utf8')
          const ray=res.headers['cf-ray']?.split('-')[0]
          const flags={size:count,branding:/cloudflare/i.test(body),
            ray:!!ray&&body.toLowerCase().includes(ray.toLowerCase()),
            cloudflarePage:/cf-error-details|cf-error-footer|cf-wrapper|cf-error-code|cdn-cgi\/styles\/cf.errors/i.test(body),
            blocked:/you have been blocked|access denied|you are unable to access|has been blocked|error 1020/i.test(body),
            generic:/403 Forbidden/i.test(body),mentionsAccess:/Cloudflare Access/i.test(body),
            challenge:/challenge-platform/i.test(body),code:body.match(/(?:error|code)[\s:#]*(1\d{3})\b/i)?.[1]??null}
          const confirmedBrandedBlock=!!(flags.branding&&flags.ray&&flags.cloudflarePage&&flags.blocked&&
            res.headers['content-type']?.includes('text/html')&&!res.headers['x-robots-tag']&&!flags.challenge&&
            !res.headers['retry-after']&&!res.headers['cf-mitigated']&&!res.headers.location&&
            !/Access verified|Test catalogue|_emdash\/admin|Trial sample|Private test gate/.test(body))
          resolve({headers:res.headersDistinct,status:403,hasBody:count>0,confirmedBrandedBlock,shape:flags})
        })
        res.once('error',reject)
        return
      }
      if(res.statusCode===302){
        const chunks=[]
        let n=0
        res.on('data',chunk=>{n+=chunk.length;if(n>8192){finish(true,'too-large');res.destroy()}else chunks.push(chunk)})
        res.once('end',()=>{
          const body=Buffer.concat(chunks).toString('utf8')
          const where=res.headers.location
          const stub=n>0&&redirectStub(body,where)
          const shape={bytes:n,stub,containsRedirect:!!where&&body.replaceAll('&amp;','&').includes(where),
            generic302:body.includes('302 Found'),cloudflare:/cloudflare/i.test(body),
            tags:(body.match(/<\/?[a-zA-Z]+/g)??[]).slice(0,25).map(t=>/^<\/?(html|head|meta|title|a|body|h1|center|p|hr|script|style|div)$/i.test(t)?t:'other'),
            session:res.headers['set-cookie']?.some(s=>/^(?:__Host-chia-5|CF_Authorization)=/i.test(s))??false}
          finish(n>0&&!stub,undefined,shape)
        })
        res.once('error',reject)
        return
      }
      res.once('data',data=>{
        const s=data.toString('utf8')
        const error=/nothing (is )?here|not found|no worker|no site|isn't configured|has not been set up/i.test(s)?'route-not-found':
          /error[\s:#]*(1\d{3})/i.exec(s)?.[1]??(/cloudflare access/i.test(s)?'access-error':'other')
        finish(true,error);res.destroy()
      })
      res.once('end',()=>finish(false))
      res.once('error',reject)
    })
    r.once('error',reject)
    r.end()
  })
}
async function execute(){
  assert.equal(process.cwd(),cwd)
  step='OAuth'
  const {id,profile}=verifiedProject()
  const base=api+'/accounts/'+id
  record('single-authorized-account',true)
  const send=globalThis.fetch.bind(globalThis)
  let expected
  globalThis.fetch=async(input,init)=>{
    const req=new Request(input,init)
    assert(req.url===expected?.url&&req.method===expected.method&&req.url.startsWith(base+'/'))
    return send(req,{redirect:'error',signal:AbortSignal.timeout(25000)})
  }
  const {resolveProfile}=await import('../node_modules/cf/dist/oauth-47a688c3.mjs')
  const {createCommandClient}=await import('../node_modules/cf/dist/auth-f70eab9d.mjs')
  assert.equal(resolveProfile(profile),profile)
  const client=await createCommandClient({})
  assert.equal(client.baseUrl,api)
  async function call(label,path,method='GET',body,absent=false){
    step=label
    if(method!=='GET')expect([workerByName,'/workers/workers','/access/apps','/workers/scripts/'+site,'/d1/database','/r2/buckets','/storage/kv/namespaces'].includes(path)||(method==='POST'&&path.startsWith('/d1/database/')&&path==='/d1/database/'+read(filename('db')).id+'/query'&&/^SELECT count\(\*\) AS n FROM sqlite_schema WHERE /.test(body.sql)),'restricted writes')
    assert(path.startsWith('/')&&!path.includes('..')&&!path.includes('://'))
    const url=base+path
    expected={url,method}
    const options={method}
    if(body instanceof FormData)options.body=body
    else if(body!==undefined){options.headers={'Content-Type':path.endsWith('/secrets-bulk')?'application/merge-patch+json':'application/json'};options.body=JSON.stringify(body)}
    const res=await client.fetch(url,options,{timeoutInSeconds:30,maxRetries:0})
    expected=null
    const data=await res.json()
    const codes=data.errors?.map(e=>e.code).filter(Number.isInteger)??[]
    if(absent&&res.status===404&&codes.includes(10007))return null
    if(!res.ok||!data.success){
      record(label,{status:res.status,codes,
        errors:(data.errors??[]).map(e=>/permission|unauthorized|authentication|access denied|forbidden/i.test(e.message)?'permission':
          /payment|purchase|upgrade|billing|subscription/i.test(e.message)?'billing':
          /subdomain|workers.dev/i.test(e.message)?'subdomain':/policy|policies/i.test(e.message)?'policy':
          /too many terms|compound SELECT/i.test(e.message)?'compound':
          /too many (?:columns|arguments|SQL)/i.test(e.message)?'function or table limit':
          /too large|too long|too big|output limit/i.test(e.message)?'oversized':
          /expression|stack overflow|parser stack/i.test(e.message)?'expression limit':
          /no such (table|column)/i.test(e.message)?'model':
          /authorization denied|not authorized/i.test(e.message)?'unauthorized SQL':
          /syntax|incomplete input/i.test(e.message)?'syntax':
          /ambiguous/i.test(e.message)?'ambiguous':/UNION|ORDER BY/i.test(e.message)?'union':
          /unique constraint failed/i.test(e.message)?'unique':/destinat/i.test(e.message)?'destination':/already exists/i.test(e.message)?'exists':'other')})
      throw Error('API')
    }
    if(Array.isArray(data.result)&&data.result_info?.total_count!=null)assert.equal(data.result_info.total_count,data.result.length)
    if(method!=='GET')record(label,{status:res.status})
    return data.result
  }
  const workerByName='/workers/workers/'+site
  const setHost=async enabled=>{
    await call(enabled?'protected host on':'host off',workerByName,'PATCH',{subdomain:{enabled,previews_enabled:false}})
    const v=await call('reread host',workerByName)
    expect(v.id===read(filename('worker')).id,'host ownership')
    verifyWorker(v,enabled)
    record('host readback',{enabled,previews:false})
  }
  const verifyWorker=(w,enabled=false)=>{
    expect(w?.name===site&&idOk(w.id),'worker identity')
    expect(w.subdomain?.enabled===enabled&&w.subdomain?.previews_enabled===false,'workers.dev and previews')
    expect(!w.subdomain.url||w.subdomain.url===origin,'exact worker hostname')
    expect(!w.logpush&&!w.observability?.enabled&&!w.tail_consumers?.length,'no logs or tail')
    expect(!Object.values(w.references??{}).some(v=>v?.length),'no external references')
    return w
  }
  if(mode==='close'){
    const v=await call('ownership',workerByName)
    expect(v.id===read(filename('worker')).id&&v.name===site,'owner check')
    await setHost(false)
    return
  }
  const appName='Private '+site
  const plans=await call('plans','/subscriptions')
  expect(plans.length===2&&['teams_free','r2_paid'].every(p=>plans.some(item=>item.rate_plan?.id===p&&item.price===0)),'existing zero base prices')
  const domain=await call('host','/workers/subdomain')
  expect(domain.subdomain===sub,'approved workers.dev suffix')
  const org=await call('organization','/access/organizations')
  expect(/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(org.auth_domain),'organization domain')
  const providers=await call('providers','/access/identity_providers')
  expect(providers.length===1&&providers[0].type==='cloudflare'&&providers[0].config?.restrict_to_account_members===true&&idOk(providers[0].id),'only Cloudflare members can log in')
  const members=await call('membership count','/members')
  expect(members.length===1&&members[0].status==='accepted','sole active member')
  record('member-only-idp-and-single-operator')
  const apps=await call('apps','/access/apps')
  expect(apps.every(a=>a.name==='Private chia-lin-trial-p6a'||a.name===appName),'known applications only')
  if(mode==='check'){
    const buckets=await call('storage','/r2/metrics')
    const dbs=await call('db inventory','/d1/database')
    const kvs=await call('kv inventory','/storage/kv/namespaces')
    const list=(await call('bucket inventory','/r2/buckets')).buckets
    const found=await call('worker inventory',workerByName,'GET',undefined,true)
    expect(!found&&!apps.some(a=>a.name===appName)&&!list.some(b=>b.name===site+'-media')&&!dbs.some(d=>d.name===site+'-db')&&!kvs.some(k=>k.title===site+'-session'),'names unused')
    expect(buckets.standard.published.payloadSize<1e8&&buckets.standard.uploaded.payloadSize<1e8&&dbs.length<10&&list.length<5,'low shared usage')
    record('review',{onlyExpectedSubscriptions:true,existingD1:dbs.length,existingKV:kvs.length,existingBuckets:list.length,freeConfirmedIn6A:true,unused:true})
    return
  }
  const workerFile=filename('worker'),appFile=filename('app')
  let w=await call('worker lookup',workerByName,'GET',undefined,true)
  if(mode==='shell'){
    expect(w===null&&!existsSync(workerFile)&&!existsSync(appFile),'unoccupied target')
    const created=await call('create closed worker','/workers/workers','POST',{
      name:site,logpush:false,observability:{enabled:false},subdomain:{enabled:false,previews_enabled:false}})
    expect(created.name===site&&idOk(created.id),'new worker matched')
    save(workerFile,{site,id:created.id})
    w=await call('read newly created worker',workerByName)
  }
  const known=read(workerFile)
  expect(known.site===site&&known.id===w?.id,'owned shell')
  verifyWorker(w,['bindings','deploy','audit'].includes(mode))
  record('worker-route',{enabled:w.subdomain.enabled,previews:w.subdomain.previews_enabled,refs:0})
  if(mode==='shell')return
  const appConfig={type:'self_hosted',name:appName,destinations:[{type:'worker',worker_id:w.id}],
    allowed_idps:[providers[0].id],session_duration:'1h',auto_redirect_to_identity:false,
    app_launcher_visible:false,options_preflight_bypass:false,
    policies:[{name:'Sole member of approved account',decision:'allow',include:[{cloudflare_account_member:{account_id:id}}]}]}
  if(mode==='access'){
    expect(!existsSync(appFile),'new application')
    const created=await call('create worker Access','/access/apps','POST',appConfig)
    expect(created.name===appName&&idOk(created.id),'created app identity')
    save(appFile,{id:created.id,site})
  }
  const knownApp=read(appFile)
  expect(knownApp.site===site&&idOk(knownApp.id),'owned Access application')
  async function verifyApp(){
    const app=await call('app details','/access/apps/'+knownApp.id)
    expect(app.id===knownApp.id&&app.type==='self_hosted'&&app.name===appName&&/^[a-f0-9]{64}$/.test(app.aud),'app identity')
    expect(app.destinations?.length===1&&app.destinations[0].type==='worker'&&app.destinations[0].worker_id===w.id,'worker-level all traffic')
    expect(app.allowed_idps?.length===1&&app.allowed_idps[0]===providers[0].id&&!app.options_preflight_bypass&&!app.allow_authenticate_via_warp,'no alternate idp')
    expect(app.policies?.length===1&&idOk(app.policies[0].id),'exactly one policy')
    const policy=app.policies[0].include?app.policies[0]:await call('read policy','/access/apps/'+knownApp.id+'/policies/'+app.policies[0].id)
    expect(policy.decision==='allow'&&policy.include?.length===1&&policy.include[0].cloudflare_account_member?.account_id===id,'only verified member')
    record('worker-specific-access',{allTraffic:true,soleMember:true,alternativeLogins:false})
    return app
  }
  const app=await verifyApp()
  if(mode==='access')return
  expect(app.session_duration==='1h','one hour access')
  const policyFile=filename('policy')
  if(!existsSync(policyFile))save(policyFile,{team:org.auth_domain,audience:app.aud})
  const policy=read(policyFile)
  expect(policy.team===org.auth_domain&&policy.audience===app.aud,'fixed application')
  async function versions(){
    const r=await call('read versions',workerByName+'/versions')
    const v=r.items??r
    expect(Array.isArray(v),'valid versions')
    return v
  }
  async function noPreview(){
    const r=await call('check preview list',workerByName+'/previews')
    const rows=r.items??r
    expect(Array.isArray(rows)&&rows.length===0,'empty previews')
    record('no branch previews')
  }
  const gateFile=filename('canary')
  const scriptPath='/workers/scripts/'+site
  async function currentDeploy(){
    const d=await call('deployment state',scriptPath+'/deployments')
    const roster=(d.deployments??d)[0]?.versions
    expect(roster?.length===1&&roster[0].percentage===100&&idOk(roster[0].version_id),'one active version')
    return roster[0].version_id
  }
  if(mode==='canary'){
    expect(!existsSync(gateFile)&&(await versions()).length===0,'unversioned project only')
    const form=new FormData()
    form.set('metadata',JSON.stringify({main_module:'gate.mjs',compatibility_date:'2026-10-01',bindings:[],
      logpush:false,observability:{enabled:false}}))
    form.set('gate.mjs',new Blob([gateSource],{type:'application/javascript+module'}),'gate.mjs')
    const created=await call('deny-only canary','/workers/scripts/'+site,'PUT',form)
    const rows=await versions()
    expect(rows.length===1&&idOk(rows[0].id),'only gate version')
    save(gateFile,{sha256:sha(gateSource),version:rows[0].id})
    record('canary',{noBindings:true,sha256:sha(gateSource),size:Buffer.byteLength(gateSource),
      startupMs:Number.isFinite(created.startup_time_ms)?created.startup_time_ms:null})
    const current=await call('canary route',workerByName)
    expect(current.id===w.id,'unchanged worker')
    verifyWorker(current)
    await verifyApp()
    return
  }
  if(mode==='deploy'||mode==='audit'||mode==='live'){
    const db=read(filename('db')),kv=read(filename('blog')),bucket=read(filename('bucket'))
    expect(db.name===site+'-db'&&kv.title===site+'-session'&&bucket.name===site+'-media'&&idOk(db.id)&&idOk(kv.id),'only dedicated resources')
    const bucketPath='/r2/buckets/'+bucket.name+'/domains/'
    expect(!(await call('r2 public',bucketPath+'managed')).enabled&&!(await call('r2 domains',bucketPath+'custom')).domains.length,'private bucket')
    const verifyBindings=async()=>{
      const b=(await call('settings',scriptPath+'/settings')).bindings
      const binding=name=>b.find(v=>v.name===name)
      const d=binding('DB')
      expect(b.length===5&&d.type==='d1'&&(d.id??d.database_id)===db.id&&binding('MEDIA').bucket_name===bucket.name&&binding('SESSION').namespace_id===kv.id&&binding('ASSETS').type==='assets'&&binding('IMAGES').type==='images','only five intended bindings')
      record('matched five dedicated bindings')
    }
    if(mode==='deploy'){
      const access=read(filename('probe'))
      expect(access.verified&&access.version===await currentDeploy()&&!existsSync(filename('deployed')),'only verified empty gate')
      const check=await call('empty D1','/d1/database/'+db.id+'/query','POST',{sql:"SELECT count(*) AS n FROM sqlite_schema WHERE name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'"})
      expect(check[0].results[0].n===0,'new empty blog')
      const {pack}=await import('./p6b-blog-pack.mjs')
      step='pack'
      const log=console.log
      let pkg
      try{console.log=()=>{};pkg=pack('build-MABiNV',{account:id,db:db.id,kv:kv.id})}finally{console.log=log}
      const packageRoot=pkg.prebuilt
      const manifest=read(resolve(packageRoot,'../manifest.json')).manifest
      const known=read(join(root,'.local/p6b-blog/build-MABiNV/manifest.json'))
      expect(!pkg.placeholder&&pkg.dependencies.astro==='7.5.5'&&pkg.dependencies.emdash==='1.8.0'&&pkg.dependencies.cf==='1.4.0'&&
       pkg.commit==='9787470108ded8a82d9a10b15e5953044ea48c46'&&Object.keys(manifest).length===Object.keys(known.manifest).length&&Object.keys(manifest).every(k=>k.endsWith('config.json')||manifest[k]===known.manifest[k]),'approved version and package')
      const asset=Object.keys(manifest).find(k=>k.startsWith('workers/default/assets/_astro/')&&k.endsWith('.css')).slice('workers/default/assets'.length)
      record('native only',{asset,sha256:pkg.outputSHA256,commit:pkg.commit,modules:pkg.modules,assets:pkg.assets,dry:pkg.dry})
      await setHost(false)
      await verifyApp()
      await noPreview()
    step='verified cf deploy'
    const run=spawnSync(process.execPath,[join(root,'node_modules/cf/bin/cf'),'deploy','--prebuilt','--no-provision','--profile',profile],
      {cwd:packageRoot,env:{...isolatedEnv(),CLOUDFLARE_ACCOUNT_ID:id,CLOUDFLARE_API_RETRY:'0'},
        stdio:['ignore','pipe','pipe'],windowsHide:true,encoding:'utf8',timeout:165000,maxBuffer:8000000})
    const text=String(run.stdout)+'\n'+String(run.stderr)
    const codes=[...text.matchAll(/(?:code[: ]+|\[code: )(\d{4,6})/ig)].map(m=>Number(m[1]))
    const ms=text.match(/Startup Time:\s*([\d.]+)\s*ms/i)
    record('cf deployment',{exit:run.status,codes,startupMs:ms?Number(ms[1]):null,
      sizeFailure:/too large|exceeds.*size/i.test(text),permission:/unauthorized|permission|authentication error/i.test(text),
      billing:/purchase|requires.*paid|upgrade your plan/i.test(text),images:/images binding|images feature/i.test(text),
      missingSecret:/required secret|inherit binding/i.test(text)})
    const now=await call('read after upload',workerByName)
    if(now.subdomain.enabled||now.subdomain.previews_enabled)await setHost(false)
    expect(run.status===0,'deployment outcome needs inspection')
    const version=await currentDeploy()

      expect(version!==access.version,'native version live')
      save(filename('deployed'),{version,asset,digest:pkg.outputSHA256})
      await verifyApp()
      await noPreview()
      await verifyBindings()
      return
    }
    await verifyBindings()
    expect(await currentDeploy()===read(filename('deployed')).version,'same deployed version')
    if(mode==='audit'){await noPreview();return}
  }
  if(mode==='probe'||mode==='live'){
    const gate=mode==='probe',version=read(filename(gate?'canary':'deployed')).version
    expect(await currentDeploy()===version,'expected build at 100 percent')
    await noPreview()
    const paths=['/','/_emdash/admin/login','/_emdash/api/setup/status','/_emdash/api/media','/_emdash/api/media/file/test.jpg','/_image?'+new URLSearchParams({href:'/_emdash/api/media/file/test.jpg',w:'320',q:'85',f:'webp',fit:'scale-down'}),'/robots.txt','/favicon.svg','/posts','/posts/p6b-trial-1','/_emdash/api/content/posts']
    if(!gate)paths.push(read(filename('deployed')).asset)
    let passed=false
    try{
      await setHost(true)
      await verifyApp()
      const pause=ms=>new Promise(done=>setTimeout(done,ms))
      await pause(12000)
      for(const path of paths){
        step='check '+path
        const get=()=>anonymous(origin+path,{method:'GET',agent:false,rejectUnauthorized:true,signal:AbortSignal.timeout(9000)})
        let r=await get()
        if(r.status===404)for(const ms of [12000,23000,30000,40000]){
          if(r.status!==404)break
          await pause(ms);await verifyApp();r=await get()
        }
        const u=r.status===302?new URL(r.headers.location[0]):null
        const ok=!r.hasBody&&u?.origin==='https://'+org.auth_domain&&u.pathname==='/cdn-cgi/access/login/'+host&&u.searchParams.get('kid')===app.aud&&u.searchParams.get('redirect_url')===path&&r.headers['cache-control']?.some(h=>h.includes('no-store'))
        record('anonymous',{path,status:r.status,valid:!!ok})
        expect(ok,'access challenge')
        await pause(1100)
      }
      const r=await anonymous('https://'+version.slice(0,8)+'-'+host+'/',{method:'GET',agent:false,rejectUnauthorized:true,signal:AbortSignal.timeout(9000)})
      record('preview',r.status)
      expect(r.status===404&&!r.headers.location,'preview off')
      await verifyApp()
      verifyWorker(await call('verified hostname',workerByName),true)
      save(filename(mode),{site,at:Date.now(),version,verified:true})
      passed=true
    }finally{if(!passed){const before=step;await setHost(false);step=before}}
    return
  }
  if(mode==='bindings'||mode==='deploy'){
    const access=read(filename('probe'))
    expect(access.site===site&&access.verified&&Date.now()-access.at<3600000&&access.version===await currentDeploy(),'verified gate')
    const loginFile=readdirSync(out).filter(f=>/^end-user-\d+\.json$/.test(f)).sort().at(-1)
    const user=read(join(out,loginFile))
    expect(user.complete&&user.accessIdentityVerified&&user.expected,'verified individual CLI login')
    await noPreview()
  }
  if(mode==='bindings'){
    const dbName=site+'-db',bucket=site+'-media'
    const r2='/r2/buckets',d1='/d1/database',kv='/storage/kv/namespaces'
    const space=await call('check R2 storage','/r2/metrics')
    for(const kind of ['standard','infrequentAccess'])for(const stage of ['published','uploaded']){
      const stats=space[kind][stage]
      expect(stats.objects<10&&stats.payloadSize<100000000&&stats.metadataSize<10000000,'low shared storage before trial')
    }
    const quotaFile=readdirSync(out).filter(f=>/^limits-\d+\.json$/.test(f)).sort().at(-1)
    const quota=read(join(out,quotaFile))
    expect(quota.singleTarget&&quota.readOnly&&Date.now()-Date.parse(quota.at)<3600000&&
       Number.isFinite(quota.r2Operations31d?.requests)&&quota.r2Operations31d.requests<10000,'ample R2 request allowance')
    // Retry after interruption only for resources already tracked by an exact ID.
    const buckets=(await call('bucket list',r2)).buckets
    if(!existsSync(filename('bucket'))){
      expect(!buckets.some(x=>x.name===bucket),'no name conflicts in dedicated trial')
      const created=await call('new private Standard bucket',r2,'POST',{name:bucket,storageClass:'Standard',locationHint:'apac'})
      expect(created.name===bucket,'created exact bucket')
      save(filename('bucket'),{name:bucket,creation:created.creation_date??null})
    }
    const object=await call('R2 settings',r2+'/'+bucket)
    expect(object.name===bucket&&(object.storage_class??object.storageClass)==='Standard','Standard only')
    const managed=await call('managed public domain',r2+'/'+bucket+'/domains/managed')
    const custom=await call('custom public domains',r2+'/'+bucket+'/domains/custom')
    expect(managed.enabled===false&&Array.isArray(custom.domains)&&custom.domains.length===0,'private R2 only')
    record('private R2',{bucket,storage:'Standard',managed:false,custom:0})
    const dbs=await call('D1 inventory',d1)
    if(!existsSync(filename('db'))){
      expect(dbs.length<10&&!dbs.some(x=>x.name===dbName),'fresh D1 inventory')
      const created=await call('new empty D1',d1,'POST',{name:dbName,primary_location_hint:'apac'})
      expect(created.name===dbName&&idOk(created.uuid),'new D1 identity')
      save(filename('db'),{name:dbName,id:created.uuid})
    }
    const database=read(filename('db'))
    expect(idOk(database.id)&&database.name===dbName,'known db')
    const info=await call('D1 settings',d1+'/'+database.id)
    expect(info.name===dbName&&info.uuid===database.id,'matching db')
    const schema=await call('empty database check',d1+'/'+database.id+'/query','POST',{sql:"SELECT count(*) AS n FROM sqlite_schema WHERE name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'"})
    expect(schema[0].success&&schema[0].results[0].n===0,'virgin database')
    record('D1',{name:dbName,empty:true})
    for(const kind of ['blog']){
      const title=site+'-session'
      const all=await call('KV inventory',kv)
      if(!existsSync(filename(kind))){
        expect(all.every(n=>n.title!==title),'unused KV name')
        const created=await call('new SESSION '+kind,kv,'POST',{title})
        expect(created.title===title&&idOk(created.id),'created SESSION identity')
        save(filename(kind),{title,id:created.id})
      }
      const knownKV=read(filename(kind))
      expect(knownKV.title===title&&idOk(knownKV.id),'owned namespace')
      const space=await call('read KV',kv+'/'+knownKV.id)
      expect(space.title===title&&space.id===knownKV.id,'bound KV')
      record('SESSION',title)
    }

    return
  }

  throw Error('mode')
}
if(import.meta.main){
  try{
    assert.equal(process.argv.length,3)
    assert(actions.includes(mode))
    assert(realpathSync.native(cwd)===cwd&&readdirSync(cwd).length===0)
    if(process.env.P6B_CONTROLLER==='1'){
      try{await execute();proof.complete=true}
      catch(e){proof.failedAt=step;proof.source=e.stack?.match(/p6b-cloud\.mjs:\d+/)?.[0]??'cf'}
      console.log(JSON.stringify(proof))
    }else{
      for(const d of [out,dir]){mkdirSync(d,{recursive:true});assert.equal(realpathSync.native(d),d)}
      const r=spawnSync(process.execPath,[import.meta.filename,mode],{cwd,env:{...isolatedEnv(),CLOUDFLARE_API_RETRY:'0',
        P6B_CONTROLLER:'1'},encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true,timeout:mode==='enroll'?920000:300000})
      assert.equal(r.status,0)
      const result=JSON.parse(r.stdout)
      assert(result.mode===mode&&result.site===site)
      const name=site+'-'+mode+'-'+Date.now()+'.json'
      save(join(out,name),result)
      console.log(name,JSON.stringify({...result,ingress:undefined}))
      if(!result.complete)process.exitCode=1
    }
  }catch(e){console.error('Stopped; verify state before any further action',e.stack?.match(/p6b-cloud\.mjs:\d+/)?.[0]??'');process.exitCode=1}
}
