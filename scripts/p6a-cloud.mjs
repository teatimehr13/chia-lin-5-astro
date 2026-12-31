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
import {checkIngress} from './p6a-ingress.mjs'
const root=resolve(import.meta.dirname,'..')
const cwd=join(root,'.local/p6a-auth/empty')
const dir=join(root,'.local/p6a-control')
const out=join(root,'evidence/6a/cloud')
const mode=process.argv[2],site='chia-lin-trial-p6a'+(process.argv[3]==='dr'?'dr':'')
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
const actions=['shell','access','state','canary','probe','close','bindings','bootstrap','web-check','inspect','db-status','native-input','native-deploy','native-check','native-arm','native-lock','site-init','site-seed','site-audit','site-switch','private-deploy','private-check','private-audit','private-qa-deploy','private-qa-check','private-qa-audit','private-revert','private-dr','private-dr-fault','private-object','private-sample','private-dr-lock']
const gateSource=`export default {
 async fetch(req,env,ctx){
  const headers={"Cache-Control":"private, no-store","X-Robots-Tag":"noindex, nofollow","Content-Type":"text/plain; charset=utf-8","Content-Security-Policy":"default-src 'none'"}
  if(req.method==="GET" && new URL(req.url).pathname==="/" && ctx.access?.aud){
    const user=await ctx.access.getIdentity()
    if(user?.email)return new Response("6A · Access verified · Private test gate", {headers})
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
  expect(apps.every(a=>['chia-lin-trial-p6a','chia-lin-trial-p6adr'].some(n=>{
    const f=join(dir,n+'-app.json')
    return existsSync(f)&&read(f).id===a.id&&a.name==='Private '+n
  })),'no unrelated applications')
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
  verifyWorker(w,['bindings','bootstrap','site-init','private-audit','private-qa-deploy','private-qa-audit','private-revert','private-dr','private-dr-fault','private-object','private-sample','private-dr-lock','native-input','native-deploy','native-arm','native-lock'].includes(mode)||['inspect','db-status'].includes(mode)&&w.subdomain.enabled)
  record('worker-route',{enabled:w.subdomain.enabled,previews:w.subdomain.previews_enabled,refs:0})
  if(mode==='shell')return
  const appConfig={type:'self_hosted',name:appName,destinations:[{type:'worker',worker_id:w.id}],
    allowed_idps:[providers[0].id],session_duration:'24h',auto_redirect_to_identity:false,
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
  if(/^(native|private|site)-/.test(mode)){
    expect(site==='chia-lin-trial-p6a'&&app.session_duration==='24h','trial only with Access session limit')
    const p=filename('policy')
    if(mode==='native-input'&&!existsSync(p))save(p,{team:org.auth_domain,audience:app.aud})
    const scope=read(p)
    expect(scope.team===org.auth_domain&&scope.audience===app.aud,'pinned public Access issuer and audience')
    if(mode==='native-input')return
  }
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
  const native=mode.startsWith('native-')
  const qa=mode.startsWith('private-qa-')
  const buildName=qa?'p6a-b1nXS6':native?'p6a-iyA3Oa':'p6a-ycHotW'
  const localBuild=join(root,'.local',buildName,'chia-lin-5-astro')
  const phase=mode.startsWith('private-')?'private':'bootstrap'
  const packageId=qa?'cloud-3rE8mh':native?'cloud-F50jwr':phase==='private'?'cloud-kuq8Ku':'cloud-IY9U6L'
  const versionFile=filename(qa?'deployed-qa':native?'deployed-native':'deployed-'+phase)
  const scriptPath='/workers/scripts/'+site
  async function validatePackage(){
    expect(site==='chia-lin-trial-p6a','approved deployment name')
    const checked=read(join(out,'bound-'+buildName+'.json'))
    const dry=read(join(root,'evidence/6a/a',qa?'cli-1798600464134.json':native?'cli-1798598501584.json':'cli-1798597092467.json'))
    const verified=recheck(localBuild,packageId)
    if(native)expect(checked.native===true&&verified.outputSHA256==='e1c243ae2fe9df965328d2313524dd2f21f993704586a7e5f0f8cc29c5a3442f','native client provenance')
    expect(checked.site===site&&checked.origin===origin&&checked.reports[phase].outputSHA256===verified.outputSHA256&&
      checked.staged===verified.sourceSHA256&&dry.ok&&dry.profiles.some(p=>p.id===packageId&&p.phase===phase&&
        p.outputSHA256===verified.outputSHA256&&p.cli.dryRunCompleted),'checked package')
    const cwd=join(localBuild,'.local',packageId,'prebuilt')
    const files=join(cwd,'.cloudflare/output/v1')
    const cfg=read(join(files,'workers/default/worker.config.json'))
    expect(read(join(files,'config.json')).settings.accountId===id&&cfg.name===site&&cfg.workersDev===false&&
      cfg.previewUrls===false&&!cfg.observability.enabled&&!cfg.logpush&&cfg.env.SESSION.id===read(filename(phase)).id&&
      cfg.env.DB.id===read(filename('db')).id&&cfg.env.MEDIA.name===site+'-media'&&
      Object.keys(cfg.env).sort().join(',')===(phase==='private'?'ASSETS,DB,IMAGES,INQUIRY_HASH_KEY,INQUIRY_MODE,INQUIRY_ORIGIN,MEDIA,SESSION':'ASSETS,CHIA_SETUP_SECRET,CHIA_SETUP_UNTIL,DB,IMAGES,MEDIA,SESSION'),'verified bindings')
    if(phase==='private')expect(cfg.env.INQUIRY_MODE.value==='mock'&&cfg.env.INQUIRY_ORIGIN.value===origin&&
      cfg.env.INQUIRY_HASH_KEY.type==='secret'&&verified.outputSHA256===(qa?'be407c4503e8b0d348690047b3a91f10b67b98fc73c94bd6f7aae38f0e2c2b3e':'c0d71294734aafc1634b3d274e4b7aa96d28fe9008207f1113a47028be8323a1'),'no external delivery')
    const managed=await call('r2 managed','/r2/buckets/'+site+'-media/domains/managed')
    const custom=await call('r2 custom','/r2/buckets/'+site+'-media/domains/custom')
    expect(!managed.enabled&&custom.domains.length===0,'private media')
    record('checked build',verified.outputSHA256)
    return cwd
  }
  const secret=async(name,text)=>{
    expect(['CHIA_SETUP_SECRET','CHIA_SETUP_UNTIL'].includes(name),'limited setup binding')
    await call('set setup binding',scriptPath+'/secrets','PUT',{type:'secret_text',name,text})
  }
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
  const readDB=async stage=>{
    const d=read(filename('db'))
    expect(idOk(d.id)&&d.name===site+'-db','owned D1 for schema audit')
    const count=async sql=>{
      const result=await call('D1 check '+stage,'/d1/database/'+d.id+'/query','POST',{sql})
      expect(result.length===1&&result[0].success&&result[0].meta.rows_written===0,'query read only')
      const m=result[0].meta
      record(stage+' control SQL',{rowsRead:m.rows_read,rowsWritten:m.rows_written})
      return result[0].results[0]
    }
    const row=await count("SELECT count(*) AS tables FROM sqlite_schema WHERE type='table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'")
    record(stage+' tables',row.tables)
    if(row.tables===82){
      const counts=await count('SELECT (SELECT count(*) FROM users) AS users,(SELECT count(*) FROM credentials) AS credentials,(SELECT count(*) FROM users WHERE role=50 AND disabled=0) AS admins,(SELECT count(*) FROM _emdash_collections) AS collections,(SELECT count(*) FROM _emdash_fields) AS fields,(SELECT count(*) FROM ec_products) AS products')
      Object.assign(row,counts)
      record(stage+' model',counts)
    }
    return row
  }
  if(mode==='db-status'){await readDB('audit');return}
  const model=async phase=>{
    const {trialData}=await import('./p6a-private.mjs')
    return trialData({db:read(filename('db')),phase,call,record,expect})
  }
  if(mode.startsWith('site-')){
    const locked=read(filename('native-locked'))
    expect(locked.site===site&&Date.parse(locked.until)<Date.now()&&await currentDeploy()===locked.version,'registered and sealed bootstrap')
    expect(await settings(),'all seven original resources')
    await noPreview()
    if(mode==='site-init'){
      const db=await readDB('registered')
      expect(db.tables===82&&db.admins===1&&db.users===1&&db.credentials===1&&db.products===0&&db.collections===7&&db.fields===82,'registered empty site')
      await setHost(false)
      await verifyApp()
      await model('init')
      return
    }
    if(mode==='site-seed'){await model('seed');return}
    if(mode==='site-audit'){await model('verify');return}
    if(mode==='site-switch'){
      expect(!existsSync(filename('private-ready')),'single transfer to private')
      await model('verify')
      await verifyApp()
      const kv=read(filename('private'))
      expect(kv.id!==read(filename('bootstrap')).id&&kv.title===site+'-session-private','separate namespace')
      const namespace=await call('fresh private session','/storage/kv/namespaces/'+kv.id)
      expect(namespace.title===kv.title&&namespace.id===kv.id,'exact private KV')
      const prior=await call('retiring setup bindings',scriptPath+'/secrets')
      expect(prior.length===2&&prior.every(x=>['CHIA_SETUP_UNTIL','CHIA_SETUP_SECRET'].includes(x.name)&&x.type==='secret_text'),'only setup secrets')
      await call('retire setup and set mock binding',scriptPath+'/secrets-bulk','PATCH',{secrets:{CHIA_SETUP_UNTIL:null,CHIA_SETUP_SECRET:null,
        INQUIRY_HASH_KEY:{name:'INQUIRY_HASH_KEY',type:'secret_text',text:randomBytes(32).toString('hex')}}})
      verifyWorker(await call('closed during transition',workerByName))
      const after=await call('mock binding only',scriptPath+'/secrets')
      expect(after.length===1&&after[0].name==='INQUIRY_HASH_KEY'&&after[0].type==='secret_text','removed both setup bindings')
      const revision=await currentDeploy()
      expect(revision!==locked.version,'retired bootstrap version')
      save(filename('private-ready'),{version:revision,site})
      await verifyApp()
      record('bootstrap removed and mock only')
      return
    }
    throw Error('unknown transition')
  }
  if(mode==='private-object'){
    expect([read(filename('deployed-private')).version,read(filename('deployed-qa')).version].includes(await currentDeploy())&&await settings(),'protected trial online')
    const {fixture}=await import('./p6a-build.mjs')
    const bytes=await fixture('dr-swatch.jpg')
    const digest=sha(bytes)
    expect(bytes.length===113090&&digest==='1db1e7bad9ee11cfc02456b3a958745699b09c94131e018abf9a846480ccfda1','deterministic synthetic JPEG')
    const name='chia-lin-trial-p6adr-media',folder='/r2/buckets/'+name,file=join(dir,'chia-lin-trial-p6adr-bucket.json')
    const allowance=read(join(out,'limits-1798601328926.json'))
    const storage=await call('R2 storage budget','/r2/metrics')
    expect(Date.now()-Date.parse(allowance.at)<1800000&&allowance.singleTarget&&allowance.r2Operations31d.requests===19&&
      ['published','uploaded'].every(stage=>storage.standard[stage].payloadSize<2000000&&storage.standard[stage].objects<5),'current low shared usage')
    const list=(await call('current project buckets','/r2/buckets')).buckets
    expect(list.every(b=>b.name===site+'-media'||b.name===name),'no other buckets')
    if(!existsSync(file)){
      expect(!list.some(b=>b.name===name),'new independent backup bucket')
      const b=await call('private recovery Standard bucket','/r2/buckets','POST',{name,storageClass:'Standard',locationHint:'apac'})
      expect(b.name===name,'dr storage creation')
      save(file,{name,creation:b.creation_date??null})
    }
    const bucket=await call('DR storage class',folder)
    expect(read(file).name===name&&bucket.name===name&&(bucket.storage_class??bucket.storageClass)==='Standard','independent standard bucket')
    const managed=await call('DR public route',folder+'/domains/managed')
    const custom=await call('DR custom routes',folder+'/domains/custom')
    expect(!managed.enabled&&!custom.domains.length,'no DR public route')
    record('DR bucket',{name,managed:false,custom:0,standard:true})
    const key='synthetic-dr-'+digest.slice(0,12)+'.jpg'
    const objects=folder+'/objects'
    const before=await call('object inventory',objects)
    expect(Array.isArray(before)&&before.length<=1&&before.every(o=>o.key===key&&Number(o.size)===bytes.length),'new or known DR sample only')
    const url=base+objects+'/'+key
    if(!before.length){
      step='single synthetic DR sample'
      expected={url,method:'PUT'}
      const res=await client.fetch(url,{method:'PUT',body:bytes,headers:{'Content-Type':'application/octet-stream','If-None-Match':'*'}},{timeoutInSeconds:25,maxRetries:0})
      expected=null
      const result=await res.json()
      record('DR upload',{status:res.status,success:result.success,codes:(result.errors??[]).map(e=>e.code).filter(Number.isInteger)})
      expect(res.ok&&result.success,'private put result')
    }
    step='read DR sample'
    expected={url,method:'GET'}
    const res=await client.fetch(url,{method:'GET'},{timeoutInSeconds:25,maxRetries:0})
    expected=null
    expect(res.ok,'sample get')
    const body=Buffer.from(await res.arrayBuffer())
    expect(body.equals(bytes),'recovered original')
    const after=await call('final object inventory',objects)
    expect(after.length===1&&after[0].key===key&&Number(after[0].size)===body.length,'exact object and byte count')
    record('private round trip',{size:body.length,digest,objects:1,identical:true})
    return
  }
  if(mode==='private-dr'||mode==='private-dr-fault'){
    const version=await currentDeploy()
    expect([read(filename('deployed-private')).version,read(filename('deployed-qa')).version].includes(version)&&await settings(),'known protected data source')
    await noPreview()
    const src=read(filename('db'))
    expect(src.name===site+'-db'&&idOk(src.id),'owned source')
    const name='chia-lin-trial-p6adr-db'
    const path=join(dir,name+'.json')
    const archiveFile=filename('dr-content')
    const {contentBatch,mergeBatch,snapshot,blankSql,restorePlan}=await import('./p6a-dr-model.mjs')
    const list=await call('D1 trial inventory','/d1/database')
    expect(list.some(d=>d.uuid===src.id&&d.name===src.name)&&list.every(d=>d.uuid===src.id||d.name===name),'isolated recovery inventory')
    async function query(label,db,plan){
      expect(db===src?plan===contentBatch:db.name===name&&db.id!==src.id&&idOk(db.id),'writes may only target disposable DR')
      const batch=Array.isArray(plan)
      const data=await call(label,'/d1/database/'+db.id+'/query','POST',batch?{batch:plan.map(sql=>({sql}))}:{sql:plan})
      expect(data.length===(batch?plan.length:1)&&data.every(x=>x.success&&((batch&&plan!==contentBatch)||x.meta.rows_written===0)),'D1 recovery result')
      record(label+' SQL',{queries:data.length,read:data.reduce((n,r)=>n+r.meta.rows_read,0),written:data.reduce((n,r)=>n+r.meta.rows_written,0)})
      return plan===contentBatch?mergeBatch(data.map(x=>x.results)):data[0].results
    }
    const frozen=snapshot(await query('content source',src,contentBatch))
    expect(frozen.rows.length===245&&frozen.sha256==='4017229dda877f13ccc4a25a5dbeba01067e4afcbf5a0533230379e7672c6048','only exact synthetic content')
    record('logical archive',{sha256:frozen.sha256,counts:frozen.totals,bytes:Buffer.byteLength(JSON.stringify(frozen))})
    if(mode==='private-dr'&&!existsSync(archiveFile))save(archiveFile,frozen)
    const archive=read(archiveFile)
    expect(snapshot(archive.rows).sha256===frozen.sha256,'reloaded content copy')
    if(mode==='private-dr'&&!existsSync(path)){
      expect(list.length===1&&!list.some(d=>d.name===name),'unused disposable name')
      const created=await call('new disposable D1','/d1/database','POST',{name,primary_location_hint:'apac'})
      expect(created.name===name&&idOk(created.uuid)&&created.uuid!==src.id,'new D1 separate from source')
      save(path,{name,id:created.uuid})
    }
    const dest=read(path)
    expect(dest.name===name&&idOk(dest.id)&&dest.id!==src.id,'different approved DR target')
    const meta=await call('independent D1 details','/d1/database/'+dest.id)
    expect(meta.name===name&&meta.uuid===dest.id,'verified disposable target')
    const compare=async label=>{
      const result=snapshot(await query(label,dest,contentBatch))
      expect(result.sha256===frozen.sha256,'identical data digest')
      const [keys]=await query('DR foreign keys',dest,'SELECT count(*) AS failures FROM pragma_foreign_key_check')
      expect(keys.failures===0,'recovery foreign keys')
      record(label+' verified',{rows:result.rows.length,digest:result.sha256,foreignKeys:keys.failures})
    }
    if(mode==='private-dr'){
      const [empty]=await query('blank target',dest,blankSql)
      expect(empty.ready===1,'do not overwrite any target')
      const plan=restorePlan(archive,true)
      expect(plan.length===27,'bounded restore')
      await query('restore only synthetic content',dest,plan)
      await compare('readback')
    }else{
      await compare('before')
      const [check]=await query('fault target',dest,"SELECT count(*) AS n FROM ec_products WHERE slug='trial-product-001'")
      expect(check.n===1,'disposable row exists')
      const fail='duplicate unique key on disposable D1'
      let refused=false
      try{
        await query(fail,dest,["UPDATE ec_products SET title_zh='DR transaction check' WHERE slug='trial-product-001'",
          "INSERT INTO revisions SELECT * FROM revisions LIMIT 1"])
      }catch{
        const r=proof.steps.at(-1)
        refused=r?.name===fail&&[400,500].includes(r.value?.status)&&r.value?.errors?.includes('unique')
      }
      record('recognized D1 refusal',refused)
      await compare('after')
      expect(refused,'confirmed intentional refusal on disposable target')
    }
    return
  }
  async function withdrawnMedia(){
    const d=read(filename('db'))
    expect(d.name===site+'-db'&&idOk(d.id),'trial database for synthetic image')
    const check=await call('withdrawn synthetic reference','/d1/database/'+d.id+'/query','POST',{sql:
      "SELECT storage_key FROM media WHERE status='ready' AND size=113793 AND filename='sample-colour.jpg' AND mime_type='image/jpeg' AND (SELECT count(*) FROM media)=1 AND (SELECT count(*) FROM ec_products WHERE code='SAMPLE-EDIT' AND status='draft' AND live_revision_id IS NULL)=1"})
    const row=check[0]
    expect(check.length===1&&row.success&&row.meta.rows_written===0&&row.results.length===1,'exactly one withdrawn image')
    const key=row.results[0].storage_key
    expect(typeof key==='string'&&/^[\w-]{1,100}(?:\.[\w-]{1,64})?\.jpe?g$/i.test(key),'safe synthetic object name')
    const file=filename('withdrawn-media')
    if(!existsSync(file))save(file,{site,key})
    const known=read(file)
    expect(known.site===site&&known.key===key,'same withdrawn test image')
    record('withdrawn synthetic image',{rowsRead:row.meta.rows_read,size:113793,single:true})
    return key
  }
  if(mode==='private-dr-lock'){
    expect(await currentDeploy()===read(versionFile).version&&await settings(),'verified current private deployment')
    await noPreview()
    const main=read(filename('db'))
    const name='chia-lin-trial-p6adr-db'
    const dr=read(join(dir,name+'.json'))
    expect(main.name===site+'-db'&&dr.name===name&&idOk(dr.id)&&idOk(main.id)&&main.id!==dr.id,'two distinct D1 targets')
    const route='/d1/database/'+dr.id
    const target=await call('DR details',route)
    expect(target.name===name&&target.uuid===dr.id,'known disposable database only')
    const {snapshot,mergeBatch,contentBatch}=await import('./p6a-dr-model.mjs')
    const batch=async(label,list)=>{
      const rows=await call(label,route+'/query','POST',{batch:list})
      expect(rows.length===list.length&&rows.every(x=>x.success),'DR batch completed')
      record(label+' metrics',{queries:rows.length,read:rows.reduce((v,r)=>v+r.meta.rows_read,0),written:rows.reduce((v,r)=>v+r.meta.rows_written,0)})
      return rows
    }
    const content=async label=>{
      const rows=await batch(label,contentBatch.map(sql=>({sql})))
      const snap=snapshot(mergeBatch(rows.map(r=>r.results)))
      expect(snap.sha256==='4017229dda877f13ccc4a25a5dbeba01067e4afcbf5a0533230379e7672c6048','unaltered synthetic data')
      return snap.sha256
    }
    const original=await content('before lock')
    const create='CREATE TABLE IF NOT EXISTS chia_reference_write (id INTEGER PRIMARY KEY CHECK(id=1), token TEXT NOT NULL, acquired_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)'
    const acquire='INSERT INTO chia_reference_write (id,token) VALUES (1,?) ON CONFLICT(id) DO NOTHING'
    const release='DELETE FROM chia_reference_write WHERE id=1 AND token=?'
    const impl=readFileSync(join(root,'src/approval/reference.mjs'),'utf8')
    expect(impl.includes(acquire)&&impl.includes(release)&&readFileSync(join(root,'cms/start.sql'),'utf8').includes(create+';'),'unmodified lock SQL')
    const check={sql:'SELECT count(*) AS n FROM chia_reference_write'}
    const a=randomBytes(16).toString('hex'),b=randomBytes(16).toString('hex')
    const ask=(sql,owner)=>({sql,params:[owner]})
    const held=await batch('disposable write lock',[{sql:create},check,ask(acquire,a),ask(acquire,b),ask(release,b),check])
    expect(held[1].results[0].n===0&&held[2].meta.changes===1&&held[3].meta.changes===0&&held[4].meta.changes===0&&held[5].results[0].n===1,'one holder admitted, contender ineffective')
    const rechecked=await content('held without content changes')
    expect(rechecked===original,'compare prior state before controlled release')
    const released=await batch('verified release on DR only',[check,ask(release,a),check,ask(acquire,b),ask(release,b),check,{sql:'SELECT count(*) AS n FROM pragma_foreign_key_check'}])
    expect(released[0].results[0].n===1&&released[1].meta.changes===1&&released[2].results[0].n===0&&
      released[3].meta.changes===1&&released[4].meta.changes===1&&released[5].results[0].n===0&&released[6].results[0].n===0,'controlled release and admission')
    expect((await content('after lock'))===original,'unchanged after exercise')
    record('DR lock verified',{heldAcrossRequests:true,secondAdmission:0,otherOwnerRelease:0,released:1,subsequentAdmission:1,remaining:0,foreignKeys:0,contentUnchanged:true})
    return
  }
  if(mode==='private-sample'){
    expect(await currentDeploy()===read(versionFile).version&&await settings(),'verified restored private package')
    await noPreview()
    const key=await withdrawnMedia()
    const bucket=site+'-media'
    expect(read(filename('bucket')).name===bucket,'main private storage')
    const path='/r2/buckets/'+bucket
    expect(!(await call('managed disabled',path+'/domains/managed')).enabled&&
      !(await call('custom disabled',path+'/domains/custom')).domains.length,'no public domain')
    const list=await call('single synthetic media inventory',path+'/objects')
    expect(Array.isArray(list)&&list.length===1&&list[0].key===key&&Number(list[0].size)===113793,'one synthetic source object')
    const url=base+path+'/objects/'+key
    step='recover original JPEG'
    expected={url,method:'GET'}
    const res=await client.fetch(url,{method:'GET'},{timeoutInSeconds:25,maxRetries:0})
    expected=null
    expect(res.ok,'download synthetic test original')
    const body=Buffer.from(await res.arrayBuffer())
    const {fixture}=await import('./p6a-build.mjs')
    expect(body.length===113793&&body.equals(await fixture('sample-colour.jpg')),'only known synthetic file')
    const {snapshot}=await import('./p6a-dr-model.mjs')
    const frozen=snapshot(read(filename('dr-content')).rows)
    expect(frozen.sha256==='4017229dda877f13ccc4a25a5dbeba01067e4afcbf5a0533230379e7672c6048','exact prior synthetic DR data')
    const dest=join(root,'.local/p6a-dr-staged')
    expect(!existsSync(dest),'fresh local stage')
    mkdirSync(dest)
    expect(realpathSync.native(dest)===dest,'local-only recovery files')
    save(join(dest,'content.json'),frozen)
    writeFileSync(join(dest,'sample.jpg'),body,{flag:'wx',mode:0o600})
    record('staged for recovery',{sampleDigest:sha(body),articleDigest:frozen.sha256,bytes:body.length,objects:1,policyPrivate:true})
    return
  }
  if(mode==='private-revert'){
    expect(await currentDeploy()===read(filename('deployed-qa')).version&&await settings(),'revert only reviewed QA')
    await noPreview()
    await validatePackage()
    const target=read(versionFile)
    expect(target.packageId==='cloud-kuq8Ku'&&target.phase==='private'&&(await versions()).some(r=>r.id===target.version),'exact prior private version')
    await setHost(false)
    await verifyApp()
    await call('restore known private version',scriptPath+'/deployments','POST',{strategy:'percentage',versions:[{version_id:target.version,percentage:100}]})
    const back=await call('rollback route',workerByName)
    if(back.subdomain.enabled||back.subdomain.previews_enabled)await setHost(false)
    expect(back.id===w.id&&await currentDeploy()===target.version&&await settings(),'private version and bindings restored')
    await verifyApp()
    await noPreview()
    record('previous private restored')
    return
  }
  if(mode==='private-audit'||mode==='private-qa-audit'){
    expect(await settings()&&await currentDeploy()===read(versionFile).version,'private package online')
    await noPreview()
    const d=read(filename('db'))
    expect(d.name===site+'-db'&&idOk(d.id),'trial database')
    const rows=await call('read counts','/d1/database/'+d.id+'/query','POST',{sql:
      "SELECT (SELECT count(*) FROM users WHERE role=50 AND disabled=0) AS admins,(SELECT count(*) FROM credentials) AS passkeys,(SELECT count(*) FROM ec_products) AS products,(SELECT count(*) FROM ec_products WHERE status='published' AND live_revision_id IS NOT NULL) AS published,(SELECT count(*) FROM ec_products WHERE code='SAMPLE-EDIT') AS sample,(SELECT count(*) FROM ec_product_categories) AS categories,(SELECT count(*) FROM media) AS media,(SELECT count(*) FROM chia_reference_write) AS locks,(SELECT count(*) FROM chia_inquiry WHERE email='accepted' AND line='accepted') AS simulated,(SELECT count(*) FROM pragma_foreign_key_check) AS fk"})
    expect(rows.length===1&&rows[0].success&&rows[0].meta.rows_written===0,'control read')
    const counts=rows[0].results[0]
    expect(Object.values(counts).every(n=>Number.isSafeInteger(n)&&n>=0),'integers only')
    record('site counts',counts)
    record('audit cost',rows[0].meta.rows_read)
    if(counts.media===1&&counts.sample===1)await withdrawnMedia()
    return
  }
  if(mode==='native-arm'||mode==='native-lock'){
    const arm=mode==='native-arm'
    const auditName=arm?'native-armed':'native-locked'
    expect(!existsSync(filename(auditName)),'no duplicate setup action')
    const previous=read(arm?versionFile:filename('native-armed')).version
    expect(await currentDeploy()===previous&&await settings(),'known protected predecessor')
    await noPreview()
    if(arm){
      const f=readdirSync(out).filter(f=>f.startsWith(site+'-native-check-')&&f.endsWith('.json')).sort().at(-1)
      const c=read(join(out,f))
      expect(c.site===site&&c.mode==='native-check'&&c.complete&&!c.ingress.stopped&&Date.now()-Date.parse(c.at)<1800000&&
        c.steps.some(s=>s.name==='checked build'&&s.value==='e1c243ae2fe9df965328d2313524dd2f21f993704586a7e5f0f8cc29c5a3442f')&&
        c.ingress.accessChallenges>=39&&c.ingress.accessChallenges+c.ingress.edgeBlocks===40&&
        c.ingress.versionSamples===(await versions()).length,'verified native protection')
      await validatePackage()
      expect((await readDB('pre-arm')).tables===0,'zero application tables')
    }
    const until=new Date(Date.now()+(arm?720000:-3600000)).toISOString()
    try{
      await verifyApp()
      await secret('CHIA_SETUP_UNTIL',until)
      record(arm?'time-limited setup':'expired setup',until)
      let version
      for(let i=0;i<5;i++){
        await new Promise(done=>setTimeout(done,2000))
        version=await currentDeploy()
        if(version!==previous)break
      }
      expect(version!==previous,'deadline applied')
      save(filename(auditName),{version,until,site})
      await verifyApp()
      await noPreview()
      const after=await call('protected host after deadline',workerByName)
      verifyWorker(after,true)
      expect(after.id===w.id&&await settings(),'intact protection')
      const rows=await versions()
      expect(rows.some(r=>r.id===version),'current version present')
      record('versions reviewed',rows.length)
      for(const path of ['/_emdash/admin/setup','/_emdash/api/setup/status']){
        const r=await anonymous(origin+path,{method:'GET',agent:false,rejectUnauthorized:true,signal:AbortSignal.timeout(8000)})
        const u=r.status===302?new URL(r.headers.location[0]):null
        expect(!r.hasBody&&r.shape?.stub&&u?.origin==='https://'+org.auth_domain&&u.pathname==='/cdn-cgi/access/login/'+host&&
          u.searchParams.get('kid')===app.aud&&u.searchParams.get('redirect_url')===path,'still protected by Access')
      }
      record('anonymous setup redirects',2)
      for(const path of ['/','/mix/site.css']){
        const result=await anonymous('https://'+version.slice(0,8)+'-'+host+path,{method:'GET',agent:false,rejectUnauthorized:true,signal:AbortSignal.timeout(8000)})
        expect(result.status===404&&result.headers.server?.[0]==='cloudflare'&&!result.headers.location,'version preview closed')
      }
      record('new version checks',2)
    }catch(error){
      const failed=step
      await setHost(false)
      step=failed
      throw error
    }
    return
  }
  if(mode==='enroll'){
    const checked=read(join(out,'chia-lin-trial-p6a-web-check-1798597447663.json'))
    expect(checked.complete&&checked.site===site&&checked.ingress.accessChallenges===39&&
      checked.ingress.edgeBlocks===1&&checked.ingress.versionSamples===4,'authenticated bootstrap gate')
    expect(await currentDeploy()===read(versionFile).version,'verified bootstrap revision')
    const verify=async()=>{
      await verifyApp()
      await noPreview()
      const current=await call('protected registration host',workerByName)
      expect(current.id===w.id,'unchanged site')
      verifyWorker(current,true)
      expect(await settings(),'bootstrap settings')
    }
    await verify()
    await validatePackage()
    const {enroll}=await import('./p6a-ceremony.mjs')
    let touched=false,lastStage
    try{
      const now=Date.now()
      let next=0
      await enroll({origin,record,verify,readDB,mark:k=>{
        lastStage=k;step=k
        save(join(dir,'enroll-'+now+'-'+(++next)+'.json'),{stage:k,at:new Date().toISOString()})
      },arm:async key=>{
        touched=true
        await secret('CHIA_SETUP_SECRET',key)
        await secret('CHIA_SETUP_UNTIL',new Date(Date.now()+600000).toISOString())
        record('temporary setup started',new Date().toISOString())
        await new Promise(done=>setTimeout(done,28000))
      },lock:async()=>{
        await secret('CHIA_SETUP_UNTIL',new Date(Date.now()-3600000).toISOString())
        record('temporary setup closed',new Date().toISOString())
      }})
      save(filename('enrolled'),{site,version:await currentDeploy()})
    }catch(e){
      record('last client step',lastStage)
      if(touched){
        await setHost(false)
        await readDB('after interruption')
      }
      step=lastStage??step
      throw e
    }
    return
  }
  if(mode==='inspect'){
    const current=await currentDeploy()
    const versionsKnown=['canary','deployed-bootstrap','deployed-native','native-armed','native-locked','private-ready','deployed-private']
    record('known active build',versionsKnown.find(key=>existsSync(filename(key))&&current===read(filename(key)).version)??'unrecognized')
    await settings(existsSync(filename('deployed-private'))&&current===read(filename('deployed-private')).version?'private':'bootstrap')
    await noPreview()
    return
  }
  if(mode==='bootstrap'||mode==='native-deploy'||mode==='private-deploy'||mode==='private-qa-deploy'){
    const packageRoot=await validatePackage()
    const previous=qa?read(filename('deployed-private')).version:phase==='private'?read(filename('private-ready')).version:native?read(filename('deployed-bootstrap')).version:read(gateFile).version
    expect(!existsSync(versionFile)&&await currentDeploy()===previous,'only approved predecessor can be replaced')
    if(native)expect(await settings()&&read(join(out,'chia-lin-trial-p6a-web-check-1798597447663.json')).complete,'previous protected bootstrap')
    await noPreview()
    expect(read(join(out,'chia-lin-trial-p6a-probe-1798596876705.json')).complete,'verified anonymous checks')
    record('operator-confirmed-gate')
    if(phase==='private'){
      if(qa){
        expect(await settings(),'approved private predecessor')
        await setHost(false)
        await verifyApp()
      }
      const transferred=read(join(out,'chia-lin-trial-p6a-site-switch-1798599147141.json'))
      expect(transferred.complete&&transferred.site===site&&transferred.steps.some(s=>s.name==='bootstrap removed and mock only'),'approved transfer')
      await model('verify')
      const keys=await call('mock secret only',scriptPath+'/secrets')
      expect(keys.length===1&&keys[0].name==='INQUIRY_HASH_KEY'&&keys[0].type==='secret_text','no setup inheritance')
    }else{
    const dbID=read(filename('db')).id
    const blank=await call('empty db','/d1/database/'+dbID+'/query','POST',{sql:"SELECT count(*) AS n FROM sqlite_schema WHERE name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'"})
    expect(blank[0].results[0].n===0,'empty D1 required')
    await setHost(false)
    await verifyApp()
    // The registration window stays closed even if routing changes during the upload.
    const prior=await call('verify inherited secrets',scriptPath+'/secrets')
    if(native){
      expect(prior.length===2&&prior.every(x=>['CHIA_SETUP_UNTIL','CHIA_SETUP_SECRET'].includes(x.name)&&x.type==='secret_text'),'exact setup bindings inherited')
    }else{
    expect(prior.length===0,'clean canary secrets')
    await secret('CHIA_SETUP_UNTIL',new Date(Date.now()-3600000).toISOString())
    await secret('CHIA_SETUP_SECRET',randomBytes(32).toString('hex'))
    }
    }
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
    return
  }
  async function edgeDetail(){
    const sub=await call('legacy subdomain check','/workers/scripts/'+site+'/subdomain')
    const dep=await call('current deployments','/workers/scripts/'+site+'/deployments')
    const current=(dep.deployments??dep)[0]
    const versions=current?.versions??[]
    const matches=versions.length===1&&versions[0].version_id===read(gateFile).version&&versions[0].percentage===100
    record('route and deployment',{main:sub.enabled,preview:sub.previews_enabled,canary100:matches})
    expect(matches&&sub.previews_enabled===false,'expected canary at 100 percent with preview off')
    return sub.enabled
  }
  if(mode==='state'){
    await edgeDetail()
    return
  }
  if(mode==='bindings'){
    const verified=readdirSync(out).filter(f=>f.startsWith(site+'-probe-')&&f.endsWith('.json')).sort().at(-1)
    const check=read(join(out,verified))
    expect(check.site===site&&check.complete&&check.ingress?.accessChallenges>=39&&check.ingress.accessChallenges+(check.ingress.edgeBlocks??0)===40&&
      check.ingress?.stopped===false&&Date.now()-Date.parse(check.at)<3600000,'verified recent protected gate')
    expect(await edgeDetail(),'known protected canary')
    await noPreview()
    const dbName=site+'-db',bucket=site+'-media'
    const r2='/r2/buckets',d1='/d1/database',kv='/storage/kv/namespaces'
    const space=await call('check R2 storage','/r2/metrics')
    for(const kind of ['standard','infrequentAccess'])for(const stage of ['published','uploaded']){
      const stats=space[kind][stage]
      expect(stats.objects===0&&stats.payloadSize===0&&stats.metadataSize===0,'zero shared storage before trial')
    }
    const quotaFile=readdirSync(out).filter(f=>/^limits-\d+\.json$/.test(f)).sort().at(-1)
    const quota=read(join(out,quotaFile))
    expect(quota.singleTarget&&quota.readOnly&&Date.now()-Date.parse(quota.at)<3600000&&
       Number.isFinite(quota.r2Operations31d?.requests)&&quota.r2Operations31d.requests<10000,'ample R2 request allowance')
    // Retry after interruption only for resources already tracked by an exact ID.
    const buckets=(await call('bucket list',r2)).buckets
    if(!existsSync(filename('bucket'))){
      expect(buckets.length===0,'no preexisting buckets in dedicated trial')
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
      expect(dbs.length===0,'fresh D1 inventory')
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
    for(const kind of ['bootstrap','private']){
      const title=site+'-session-'+kind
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
    expect(read(filename('bootstrap')).id!==read(filename('private')).id,'separate sessions')
    return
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
  if(mode==='probe'||mode==='web-check'||mode==='native-check'||mode==='private-check'||mode==='private-qa-check'){
    const gate=read(gateFile),rows=await versions()
    const real=mode!=='probe'
    if(real){
      await validatePackage()
      expect(await settings()&&await currentDeploy()===read(versionFile).version,'only reviewed package')
      expect(rows.length>=1&&rows.length<=16&&rows.every(r=>idOk(r.id)),'owned versions')
      const all=await call('dedicated Worker inventory','/workers/workers')
      const workerList=all.items??all
      expect(Array.isArray(workerList)&&workerList.length===1&&workerList[0].id===w.id,'no version prefix conflicts')
    }else expect(gate.sha256===sha(gateSource)&&rows.length===1&&rows[0].id===gate.version,'known gate only')
    await noPreview()
    const media=mode==='private-check'&&existsSync(filename('withdrawn-media'))?await withdrawnMedia():undefined
    let passed=false
    try{
      await setHost(true)
      // Route activation is separate from policy creation. Allow edge convergence
      // on the empty, deny-by-default gate before attempting the first GET.
      await new Promise(done=>setTimeout(done,phase==='private'?25000:75000))
      await verifyApp()
      if(real){
        const check=await call('legacy status',scriptPath+'/subdomain')
        expect(check.enabled&&!check.previews_enabled&&(await currentDeploy())===read(versionFile).version,'real host and version')
      }else expect(await edgeDetail(),'legacy host enabled')
      let firstRequest=true
      const result=await checkIngress({origin,media,team:org.auth_domain,aud:app.aud,asset:real?'/_astro/admin-registry.Do6yZeaB.js':'/_astro/canary.js',
        versionPrefixes:real?rows.map(v=>v.id.slice(0,8)):[gate.version.slice(0,8)]},async(url,opts)=>{
        if(!firstRequest)await new Promise(done=>setTimeout(done,1100))
        firstRequest=false
        let r=await anonymous(url,opts)
        if(r.status===404&&new URL(url).origin===origin&&!proof.propagating){
          proof.propagating=[]
          for(const ms of [15000,30000]){
            if(r.status!==404||r.headers.server?.[0]!=='cloudflare')break
            proof.propagating.push({wait:ms,error:r.error})
            await new Promise(done=>setTimeout(done,ms))
            await verifyApp()
            r=await anonymous(url,{...opts,signal:AbortSignal.timeout(8000)})
          }
        }
        if(r.status!==302&&new URL(url).origin===origin)(proof.nonRedirects??=[]).push({
          status:r.status,error:r.error,body:r.hasBody,shape:r.shape,edge:r.headers.server?.[0]==='cloudflare',
          ray:!!r.headers['cf-ray'],mitigation:!!r.headers['cf-mitigated'],
          retry:!!r.headers['retry-after'],html:r.headers['content-type']?.[0]?.includes('html')??false,
          noindex:r.headers['x-robots-tag']?.[0]?.includes('noindex')??false,
          session:r.headers['set-cookie']?.some(s=>/^(?:__Host-chia-5|CF_Authorization)=/i.test(s))??false})
        if(!proof.first){
          const h=r.headers,where=h.location?.[0]??''
          const u=URL.canParse(where)?new URL(where):null
          proof.first={status:r.status,error:r.error,edge:h.server?.[0]==='cloudflare',unrecognizedBody:r.hasBody,shape:r.shape,
            hasRay:!!h['cf-ray'],hasMitigation:!!h['cf-mitigated'],hasLocation:!!where,
            cfError:/^[0-9]{3,5}$/.test(h['cf-error-code']?.[0])?h['cf-error-code'][0]:null,
            loginHost:u?.hostname===org.auth_domain,loginPath:u?.pathname==='/cdn-cgi/access/login/'+host,
            kid:u?.searchParams.get('kid')===app.aud,returnPath:u?.searchParams.get('redirect_url')==='/',
            noStore:h['cache-control']?.some(s=>s.includes('no-store'))??false}
        }
        return r
      },{gateDiagnostics:true,strict:phase==='private'})
      proof.ingress=result
      record('anonymous gate',{challenges:result.accessChallenges,blocks:result.edgeBlocks,stopped:result.stopped,
        firstFailure:result.rows.find(r=>!['access-challenge','version-denial-only','cloudflare-edge-block'].includes(r.verdict))})
      expect(!result.stopped&&result.accessChallenges>=39&&result.accessChallenges+result.edgeBlocks===40,'all unauthenticated routes')
      if(phase==='private'){
        const response=await anonymous(origin+'/_emdash/qa-6a',{method:'GET',agent:false,rejectUnauthorized:true,signal:AbortSignal.timeout(8000)})
        const u=response.status===302?new URL(response.headers.location[0]):null
        expect(response.shape?.stub&&!response.hasBody&&u?.origin==='https://'+org.auth_domain&&u.pathname==='/cdn-cgi/access/login/'+host&&
          u.searchParams.get('kid')===app.aud&&u.searchParams.get('redirect_url')==='/_emdash/qa-6a','protected QA path')
        record('test path Access redirect')
      }
      const current=await call('final gate host',workerByName)
      verifyWorker(current,true)
      await verifyApp()
      passed=true
    }finally{
      if(!passed){const reason=step;await setHost(false);step=reason}
    }
  }
}
if(import.meta.main){
  try{
    assert.equal(process.argv.length,4)
    assert(['trial','dr'].includes(process.argv[3])&&actions.includes(mode))
    assert(realpathSync.native(cwd)===cwd&&readdirSync(cwd).length===0)
    if(process.env.P6A_CONTROLLER==='1'){
      try{await execute();proof.complete=true}
      catch(e){proof.failedAt=step;proof.source=e.stack?.match(/p6a-cloud\.mjs:\d+/)?.[0]??'cf'}
      console.log(JSON.stringify(proof))
    }else{
      for(const d of [out,dir]){mkdirSync(d,{recursive:true});assert.equal(realpathSync.native(d),d)}
      const r=spawnSync(process.execPath,[import.meta.filename,mode,process.argv[3]],{cwd,env:{...isolatedEnv(),CLOUDFLARE_API_RETRY:'0',
        P6A_CONTROLLER:'1'},encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true,timeout:mode==='enroll'?920000:300000})
      assert.equal(r.status,0)
      const result=JSON.parse(r.stdout)
      assert(result.mode===mode&&result.site===site)
      const name=site+'-'+mode+'-'+Date.now()+'.json'
      save(join(out,name),result)
      console.log(name,JSON.stringify({...result,ingress:undefined}))
      if(!result.complete)process.exitCode=1
    }
  }catch(e){console.error('Stopped; verify state before any further action',e.stack?.match(/p6a-cloud\.mjs:\d+/)?.[0]??'');process.exitCode=1}
}
