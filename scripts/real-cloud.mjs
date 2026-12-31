// Private Phase 6A only. A new OS process with a clean cf environment is used for each action.
// No general-purpose HTTP, API URL, file upload or unscoped deployment arguments.
import assert from 'node:assert/strict'
import {resolve,join} from 'node:path'
import {existsSync,readFileSync,writeFileSync,realpathSync,readdirSync,mkdirSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {isolatedEnv,verifiedProject} from './p6a-account.mjs'
import {createHash,randomBytes} from 'node:crypto'
import {recheck} from './p5-cloud-check.mjs'
import {request} from 'node:https'

const root=resolve(import.meta.dirname,'..')
const cwd=join(root,'.local/p6a-auth/empty')
const dir=join(root,'.local/p6a-control')
const out=join(root,'evidence/private-preview')
const mode=process.argv[2],site='chia-lin-trial-p6a'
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
const actions=['check','media','stage','deploy','verify','resume','mime-one','mime-rest']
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
  const inflight=new Set()
  globalThis.fetch=async(input,init)=>{
    const req=new Request(input,init)
    assert((req.url===expected?.url&&req.method===expected.method||inflight.has(req.method+' '+req.url))&&req.url.startsWith(base+'/'))
    return send(req,{redirect:'error',signal:AbortSignal.timeout(25000)})
  }
  const {resolveProfile}=await import('../node_modules/cf/dist/oauth-47a688c3.mjs')
  const {createCommandClient}=await import('../node_modules/cf/dist/auth-f70eab9d.mjs')
  assert.equal(resolveProfile(profile),profile)
  const client=await createCommandClient({})
  assert.equal(client.baseUrl,api)
  async function call(label,path,method='GET',body,absent=false){
    step=label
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
          /overload|temporar|timeout|timed out|reset|retry|unavailable|internal|network/i.test(e.message)?'transient':
          /quota|daily|exceeded|limit/i.test(e.message)?'quota':/malformed|corrupt/i.test(e.message)?'malformed':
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
  expect(apps.length===2&&[site,'studio-blog-p6b'].every(n=>apps.some(a=>a.name==='Private '+n&&a.id===read(join(root,'.local',n===site?'p6a-control':'p6b-control',n+'-app.json')).id)),'both known protected workers')
  const workerFile=filename('worker'),appFile=filename('app')
  let w=await call('worker lookup',workerByName,'GET',undefined,true)
  const known=read(workerFile)
  expect(known.site===site&&known.id===w?.id,'owned shell')
  verifyWorker(w,w.subdomain.enabled)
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
  const scope=read(filename('policy'))
  expect(app.session_duration==='24h'&&scope.team===org.auth_domain&&scope.audience===app.aud,'pinned public Access issuer and audience')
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
  const phase='private',scriptPath='/workers/scripts/'+site
  async function currentDeploy(){
    const d=await call('deployment state',scriptPath+'/deployments')
    const roster=(d.deployments??d)[0]?.versions
    expect(roster?.length===1&&roster[0].percentage===100&&idOk(roster[0].version_id),'one active version')
    return roster[0].version_id
  }
  async function settings(profile=phase){
    const r=await call('binding summary',scriptPath+'/settings')
    const b=r.bindings
    expect(Array.isArray(b),'bindings array')
    const db=b.find(x=>x.name==='DB')
    const session=b.find(x=>x.name==='SESSION')
    const media=b.find(x=>x.name==='MEDIA')
    const verified={db:db?.type==='d1'&&(db.id??db.database_id)===read(filename('db')).id,
      kv:session?.type==='kv_namespace'&&session.namespace_id===read(filename(profile)).id,
      bucket:media?.type==='r2_bucket'&&media.bucket_name===site+'-media',
      assets:b.some(x=>x.name==='ASSETS'&&x.type==='assets'),images:b.some(x=>x.name==='IMAGES'&&x.type==='images'),
      setup:['CHIA_SETUP_SECRET','CHIA_SETUP_UNTIL'].every(k=>b.some(x=>x.name===k&&x.type==='secret_text')),total:b.length}
    if(profile==='private'){
      delete verified.setup
      verified.mockOnly=['INQUIRY_MODE','INQUIRY_ORIGIN'].every(k=>b.some(x=>x.name===k&&x.type==='plain_text'&&x.text===(k==='INQUIRY_MODE'?'mock':origin)))
      verified.privateKey=b.some(x=>x.name==='INQUIRY_HASH_KEY'&&x.type==='secret_text')
      verified.closedSetup=!b.some(x=>x.name?.startsWith('CHIA_SETUP'))
    }
    record('bound resources',verified)
    return Object.values(verified).every(Boolean)&&b.length===(profile==='private'?8:7)
  }
  const db=read(filename('db')),bucket=site+'-media',route='/r2/buckets/'+bucket
  expect(db.name===site+'-db'&&idOk(db.id)&&read(filename('bucket')).name===bucket,'same target')
  await noPreview()
  expect(await settings(),'same bindings')
  const prior=read(filename('deployed-private')).version,active=await currentDeploy()
  const current=()=>existsSync(filename('real-live'))?read(filename('real-live')).version:null
  expect(active===prior||active===current(),'known private deployment')
  record('current',{prior:active===prior,online:w.subdomain.enabled})
  const storage=await call('R2 metrics','/r2/metrics')
  const b=await call('standard',route)
  expect(b.name===bucket&&(b.storage_class??b.storageClass)==='Standard'&&storage.standard.published.payloadSize<100000000&&storage.standard.uploaded.payloadSize<100000000,'storage')
  const managed=await call('public domain',route+'/domains/managed'),custom=await call('custom domain',route+'/domains/custom')
  expect(!managed.enabled&&!custom.domains.length,'private only')
  record('R2 private standard',storage.standard.published.payloadSize)
  const database=await call('D1 status','/d1/database/'+db.id)
  expect(database.name===db.name&&database.uuid===db.id&&database.file_size<100000000,'D1 identity and space')
  const batch=async list=>{
    let resp
    for(let i=0;i<3;i++){
      try{resp=await call('catalogue query','/d1/database/'+db.id+'/query','POST',{batch:list.map(x=>typeof x==='string'?{sql:x}:x)});break}
      catch(e){
        if(i===2||!list.every(x=>typeof x==='string'&&x.startsWith('SELECT '))||proof.steps.at(-1)?.value?.status!==500)throw e
        await new Promise(r=>setTimeout(r,3000*(1+i)))
      }
    }
    expect(resp.length===list.length&&resp.every(x=>x.success),'D1 batch')
    return resp.map(x=>x.results)
  }
  const counts=async()=>{const [[r]]=await batch(["SELECT (SELECT count(*) FROM users WHERE role=50 AND disabled=0) AS admins,(SELECT count(*) FROM credentials) AS passkeys,(SELECT count(*) FROM ec_products) AS products,(SELECT count(*) FROM ec_products WHERE status='published' AND live_revision_id IS NOT NULL) AS published,(SELECT count(*) FROM ec_products WHERE code='SAMPLE-EDIT') AS sample,(SELECT count(*) FROM ec_product_categories) AS categories,(SELECT count(*) FROM media) AS media,(SELECT count(*) FROM revisions) AS revisions,(SELECT count(*) FROM chia_reference_write) AS locks,(SELECT count(*) FROM pragma_foreign_key_check) AS fk"])
    record('counts',r);expect(r.admins===1&&r.passkeys===1&&!r.locks&&!r.fk,'account and consistency')
    return r
  }
  const gate=async(paths=[])=>{
    for(const path of ['/', '/products/','/en/','/robots.txt','/_emdash/admin/login','/_emdash/api/auth/me','/api/inquiry','/_image','/mix/inquiry.js','/_emdash/api/media/file/test.jpg',...paths]){
      await new Promise(done=>setTimeout(done,1150))
      const probe=()=>anonymous(origin+path,{method:'GET',agent:false,rejectUnauthorized:true,signal:AbortSignal.timeout(10000)})
      let r=await probe()
      if(r.status===404||r.confirmedBrandedBlock){
        record('initial rejection',{path:path.includes('/file/')?'media':path,status:r.status,branded:!!r.confirmedBrandedBlock})
        await new Promise(done=>setTimeout(done,15000))
        await verifyApp()
        r=await probe()
      }
      if(r.status!==302)record('nonredirect',{path:path.includes('/file/')?'media':path,status:r.status,branded:!!r.confirmedBrandedBlock,shape:r.shape})
      if(r.confirmedBrandedBlock&&r.status===403&&path==='/_emdash/api/auth/dev-bypass')continue
      const u=r.status===302?new URL(r.headers.location[0]):null
      expect(!r.hasBody&&u?.origin==='https://'+org.auth_domain&&u.pathname==='/cdn-cgi/access/login/'+host&&u.searchParams.get('kid')===app.aud&&u.searchParams.get('redirect_url')===path&&r.headers['cache-control']?.some(h=>h.includes('no-store')),'anonymous '+r.status)
    }
    record('protected',10+paths.length)
  }
  const start=await counts()
  if(mode==='check'){
    if(w.subdomain.enabled)await gate()
    const list=await call('image inventory',route+'/objects')
    record('objects',list.length)
    return
  }
  const {material}=await import('./real-data.mjs')
  const data=material()
  expect(data.hash==='ceac2e36925e6f066c4e346b50d61089c2beb3bead3f51d7e20a2295c47b7349','reviewed data')
  const {objects,sets,chunks,fields}=data
  const mediaProof=filename('real-media')
  const sameDigest=new Set()
  const verifyList=async()=>{
    const items=await call('object inventory',route+'/objects?per_page=1000')
    record('inventory',items.length)
    const known=new Map(objects.map(o=>[o.key,o]))
    expect(items.filter(o=>!known.has(o.key)).length===1&&items.some(o=>!known.has(o.key)&&Number(o.size)===113793),'known original inventory')
    for(const item of items)if(known.has(item.key))expect(Number(item.size)===known.get(item.key).bytes.length,'size')
    for(const item of items)if(known.has(item.key)&&item.etag?.replaceAll('"','')===known.get(item.key).md5)sameDigest.add(item.key)
    record('matching ETags',sameDigest.size)
    return new Set(items.map(o=>o.key))
  }
  const stable=()=>expect(active===prior&&start.products===176&&start.published===175&&start.categories===43&&start.media===1&&start.sample===1&&start.revisions===236,'unchanged synthetic trial')
  if(mode==='media'){
    stable()
    expect(w.subdomain.enabled&&!existsSync(mediaProof),'old online')
    await gate()
    const limit=read(join(root,'evidence/6b/limits-1798611647909.json'))
    expect(limit.singleTarget&&Date.now()-Date.parse(limit.at)<3600000&&limit.r2Operations31d.requests===44,'R2 budget')
    const existing=await verifyList()
    let uploaded=0,done=0
    const sendFile=async(o,method)=>{
      assert(/^[A-Z0-9]{26}\.(jpg|webp|png)$/.test(o.key))
      const url=base+route+'/objects/'+o.key
      const put=method==='PUT'
      // cf attaches the credential in memory. Limit concurrent requests to the matching object.
      inflight.add(method+' '+url)
      try{
        const r=await client.fetch(url,put?{method,body:o.bytes,headers:{'Content-Type':'application/octet-stream','If-None-Match':'*'}}:{method},{timeoutInSeconds:30,maxRetries:0})
        if(!r.ok){record('object error',r.status);throw Error('R2')}
        if(put){assert((await r.json()).success);uploaded++}
        else assert(Buffer.from(await r.arrayBuffer()).equals(o.bytes))
      }finally{inflight.delete(method+' '+url)}
    }
    for(let i=0;i<objects.length;i+=3){
      const tasks=await Promise.allSettled(objects.slice(i,i+3).map(async o=>{
        if(!existing.has(o.key))await sendFile(o,'PUT')
        if(!sameDigest.has(o.key))await sendFile(o,'GET');done++
      }))
      if(tasks.some(t=>t.status==='rejected')){record('verified before stop',done);throw tasks.find(t=>t.status==='rejected').reason}
      if(done%30===0)record('verified',done)
    }
    expect((await verifyList()).size===224&&done===223,'all 223 originals verified')
    save(mediaProof,{hash:data.hash,done,uploaded})
    record('verified objects',{done,uploaded})
    return
  }
  const {plan}=await import('./real-sql.mjs')
  const sql=plan(data)
  const verified=read(mediaProof)
  expect(verified.hash===data.hash&&verified.done===223&&(await verifyList()).size===224&&sameDigest.size===223,'media complete')
  const checkBefore=async()=>{
    const {contentBatch,mergeBatch,snapshot}=await import('./p6a-dr-model.mjs')
    const known=snapshot(mergeBatch(await batch(contentBatch)))
    expect(known.sha256==='4017229dda877f13ccc4a25a5dbeba01067e4afcbf5a0533230379e7672c6048','prior synthetic published fields')
    await batch([sql.old])
  }
  const checkStage=async()=>{
    const [rows]=await batch([sql.readChunks])
    expect(rows.length===chunks.length&&rows.every((r,i)=>r.part===i&&r.source===chunks[i].table&&r.payload===chunks[i].data),'all staged chunks identical')
    record('checked staged data',data.hash)
  }
  if(mode==='stage'){
    stable()
    expect(w.subdomain.enabled,'online prior')
    await checkBefore()
    await gate()
    await batch([sql.stageSQL])
    for(let i=0;i<sql.load.length;i+=4)await batch(sql.load.slice(i,i+4))
    await checkStage()
    return
  }
  const pack=read(filename('real-build'))
  const localBuild=join(root,'.local','real-23L4m8','chia-lin-5-astro')
  const packageId='cloud-4kRZV6',versionFile=filename('real-live'),gateFile=filename('canary'),previous=prior
  const rechecked=recheck(localBuild,packageId)
  expect(pack.dir==='real-23L4m8'&&pack.id===packageId&&pack.site===site&&pack.digest===rechecked.outputSHA256&&pack.digest==='9d3e9b06546e1f7f11f80e670fb431374374a2ef710843829a89708e5ad6a2f3','pinned original assets and guard')
  const packageRoot=join(localBuild,'.local',packageId,'prebuilt'),files=join(packageRoot,'.cloudflare/output/v1')
  const cfg=read(join(files,'workers/default/worker.config.json'))
  expect(read(join(files,'config.json')).settings.accountId===id&&cfg.name===site&&cfg.workersDev===false&&cfg.previewUrls===false&&!cfg.observability.enabled&&!cfg.logpush&&cfg.env.SESSION.id===read(filename(phase)).id&&cfg.env.DB.id===db.id&&cfg.env.MEDIA.name===bucket&&Object.keys(cfg.env).sort().join(',')==='ASSETS,DB,IMAGES,INQUIRY_HASH_KEY,INQUIRY_MODE,INQUIRY_ORIGIN,MEDIA,SESSION'&&cfg.env.INQUIRY_MODE.value==='mock'&&cfg.env.INQUIRY_ORIGIN.value===origin&&cfg.env.INQUIRY_HASH_KEY.type==='secret','approved private mock settings')
  const invoke=async()=>{
    verifyWorker(await call('routes after secrets',workerByName))
    await verifyApp()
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
    expect(version!==read(gateFile).version&&version!==previous,'active build changed')
    save(versionFile,{version,phase,packageId})
    await verifyApp()
    await noPreview()
    expect(await settings(),'deployed resource IDs')
  }
  const online=async version=>{
    await noPreview()
    await verifyApp()
    expect(await currentDeploy()===version&&await settings(),'private version and bindings')
    let passed=false
    try{
      await setHost(true)
      await new Promise(r=>setTimeout(r,25000))
      await verifyApp()
      await gate(['/mix/briefing.webp','/_emdash/api/media/file/'+objects[0].key,'/sitemap.xml','/_emdash/api/setup/status','/_emdash/api/auth/dev-bypass','/catalog-order/'])
      const preview='https://'+version.slice(0,8)+'-'+host
      const r=await anonymous(preview+'/',{method:'GET',agent:false,rejectUnauthorized:true,signal:AbortSignal.timeout(10000)})
      expect(r.status===404,'preview disabled')
      await noPreview()
      await verifyApp()
      expect((await currentDeploy())===version,'final version')
      record('preview 404')
      passed=true
    }finally{
      if(!passed){const reason=step;await setHost(false);step=reason}
    }
  }
  const checkReal=async()=>{
    await batch(sql.verify)
    const end=await counts()
    expect(end.products===175&&end.published===175&&end.sample===0&&end.categories===43&&end.media===223&&end.revisions===231,'real content totals')
    record('verified all published content')
  }
  await checkStage()
  if(mode==='mime-one'||mode==='mime-rest'){
    expect(active===current()&&w.subdomain.enabled,'private real site')
    await checkReal()
    const first='01MB0SK97D3GFC0RZ7P329X7FB.jpg'
    const one=mode==='mime-one'
    if(!one){
      const last=readdirSync(out).filter(f=>/^view-\d+.json$/.test(f)).sort().at(-1)
      const view=read(join(out,last))
      expect(view.passed&&view.transformed&&view.steps.some(s=>s.label==='original'&&s.type==='image/jpeg'&&s.inline),'tested first image')
    }
    let done=0
    const fix=async(o)=>{
      const key=o.key
      const type=sets.media.find(m=>m.storage_key===key).mime_type
      assert(type===({'jpg':'image/jpeg','webp':'image/webp','png':'image/png'})[key.split('.').at(-1)])
      const url=base+route+'/objects/'+key
      const send=async(method,info={})=>{
        inflight.add(method+' '+url)
        try{
          const res=await client.fetch(url,{method,...info},{timeoutInSeconds:22,maxRetries:0})
          if(!res.ok){record('http error',res.status);throw Error('http')}
          return res
        }finally{inflight.delete(method+' '+url)}
      }
      const get=async()=>{
        const r=await send('GET')
        assert(Buffer.from(await r.arrayBuffer()).equals(o.bytes))
        return r.headers.get('content-type')
      }
      const before=await get()
      if(before!==type){
        assert(before==='application/octet-stream'||before===null)
        const r=await send('PUT',{body:o.bytes,headers:{'Content-Type':type,'If-Match':'"'+o.md5+'"'}})
        assert((await r.json()).success)
        const after=await get()
        if(one)record('mime check',{before,after})
        assert(after===type)
      }
      done++
    }
    const targets=objects.filter(o=>(o.key===first)===one)
    expect(targets.length===(one?1:222),'explicit object count')
    for(let i=0;i<targets.length;i+=4){
      const result=await Promise.allSettled(targets.slice(i,i+4).map(fix))
      if(result.some(x=>x.status==='rejected')){record('finished',done);throw result.find(x=>x.status==='rejected').reason}
    }
    sameDigest.clear()
    expect((await verifyList()).size===224&&sameDigest.size===223,'all images unchanged')
    record('correct image type',done)
    return
  }
  if(mode==='verify'){
    expect(active===current()&&w.subdomain.enabled,'already serving')
    await checkReal()
    await gate(['/mix/briefing.webp','/_emdash/api/media/file/'+objects[0].key])
    return
  }
  if(mode==='deploy'){
    stable()
    expect(!existsSync(versionFile)&&w.subdomain.enabled,'first deployment')
    await checkBefore()
    await gate()
    await setHost(false)
    await verifyApp()
    await checkBefore()
    await invoke()
  }else{
    expect(mode==='resume'&&!w.subdomain.enabled&&active===current()&&idOk(active),'only closed real version')
  }
  expect(await currentDeploy()===current()&&await settings(),'verified new worker')
  verifyWorker(await call('closed for transfer',workerByName))
  if(start.sample===1){
    await checkBefore()
    await batch(sql.swap)
    record('backed up and transferred')
  }
  await checkReal()
  await online(current())
}
if(import.meta.main){
  try{
    assert.equal(process.argv.length,4)
    assert(process.argv[3]==='trial'&&actions.includes(mode))
    assert(realpathSync.native(cwd)===cwd&&readdirSync(cwd).length===0)
    if(process.env.P6A_CONTROLLER==='1'){
      try{await execute();proof.complete=true}
      catch(e){proof.failedAt=step;proof.type=e.name;proof.lines=e.stack?.match(/real-[a-z]+\.mjs:\d+/g)?.slice(0,4);proof.source=e.stack?.match(/real-cloud\.mjs:\d+/)?.[0]??'cf'}
      console.log(JSON.stringify(proof))
    }else{
      for(const d of [out,dir]){mkdirSync(d,{recursive:true});assert.equal(realpathSync.native(d),d)}
      const r=spawnSync(process.execPath,[import.meta.filename,mode,process.argv[3]],{cwd,env:{...isolatedEnv(),CLOUDFLARE_API_RETRY:'0',
        P6A_CONTROLLER:'1'},encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true,timeout:mode==='enroll'?920000:750000})
      assert.equal(r.status,0)
      const result=JSON.parse(r.stdout)
      assert(result.mode===mode&&result.site===site)
      const name=site+'-'+mode+'-'+Date.now()+'.json'
      save(join(out,name),result)
      console.log(name,JSON.stringify({...result,ingress:undefined}))
      if(!result.complete)process.exitCode=1
    }
  }catch(e){console.error('Stopped; verify state before any further action',e.stack?.match(/real-cloud\.mjs:\d+/)?.[0]??'');process.exitCode=1}
}
