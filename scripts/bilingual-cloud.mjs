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
const actions=['review','deploy','reopen','check','home','home-status','album-deploy','album-reopen','nav-deploy','nav-reopen','header-deploy','header-reopen','undo-deploy','undo-reopen','label-deploy','label-reopen','about-deploy','about-reopen','icons-deploy','icons-reopen','crumb-deploy','crumb-reopen','frontfix-deploy','frontfix-reopen','rfq-deploy','rfq-reopen','lightform-deploy','lightform-reopen','whitetoast-deploy','whitetoast-reopen','neutraltoast-deploy','neutraltoast-reopen','contacthero-deploy','contacthero-reopen']
const updates={
  contacthero:{previous:'neutraltoast',folder:'real-hf887y',id:'cloud-SYutET',digest:'752837004a06f4b43679f9875f65de8739f3f3b08b743b0846562397cef98a92'},
  neutraltoast:{previous:'whitetoast',folder:'real-x13Cve',id:'cloud-5Tgqqm',digest:'20d0fc07bb9a26bfdd5bf0c9281419c0807d5f0962df8eca0660f58798d97f8c'},
  whitetoast:{previous:'lightform',folder:'real-LRAQDV',id:'cloud-5FMMnI',digest:'4debb9cb920bed02c275e9ebb44f3e07000513b64c2e552f9cb17d37faf05553'},
  lightform:{previous:'rfq',folder:'real-8CB6vP',id:'cloud-q4YbWu',digest:'1b31339373dae29e97171a64d748a1a51a41a4e87b20842814666a040482d5f8'},
  rfq:{previous:'frontfix',folder:'real-ThaUCL',id:'cloud-v5Bxn3',digest:'6b6d375bd300a9cd37b467ae2b2da7e090dfb1e9961855a3c9b68a4957264be4'},
  frontfix:{previous:'crumb',folder:'real-Z334kw',id:'cloud-R8FwAr',digest:'ece84bfe266536a440b6cf26fdbd47b1e80c4cf9ce6422db1463dfcfb53e529c'},
  crumb:{previous:'icons',folder:'real-Az86NF',id:'cloud-kwswzK',digest:'205680d047ccefce36024ae16fbf633141796b9f4ae93cec8e71e2695e3e144d'},
  icons:{previous:'about',folder:'real-2TChhG',id:'cloud-TaQaj6',digest:'2d196b928c80c0c0bf9ccb2e042bd37339515ce8cbf7b13d92ee5a2ee3d9b67c'},
  about:{previous:'label',folder:'real-mbEkhl',id:'cloud-vEFSR2',digest:'1abd953b26dd0aa486eda25b5a890d0c68a38f64286fa6b9d3551c502031a21f'},
  label:{previous:'undo',folder:'real-kutvnm',id:'cloud-CS651s',digest:'80e91c6f89e5e50d3b9067a9b97c5bd148a890d9b4865ec86759e61dc53d2de1'},
  undo:{previous:'header',folder:'real-yKzLps',id:'cloud-l1jixX',digest:'104dff62c6893185ab93e29def9e4867816d594ccee3b5d97433d1c7b88f29ed'},
  header:{previous:'nav',folder:'real-4PaGxo',id:'cloud-GnYITL',digest:'0d63e70b4267d9c39ce03d8052cf09938d409ac47bdded96fbbbf50730bb4339'},
  album:{previous:'bilingual',folder:'real-or9P00',id:'cloud-vEiqPm',digest:'23ee3d805489cda9bb9cbaaa5380a6e47fdc91572ae15db97579da16860ceec6'},
  nav:{previous:'album',folder:'real-O684Fy',id:'cloud-e6a0ae',digest:'01e27848672607887712ae0c3f504a02442cf9a3007741ab2fc444a25b74e86f'}
}
const release=mode.split('-')[0]
const sorting=release==='sorting'
const inline=release==='inline'||release==='mobile'||sorting
const automatic=inline||release==='automatic'
const submitLabel=automatic||release==='submit'
const concise=submitLabel||release==='concise'
const turnstile=concise||release==='turnstile'
const spinner=turnstile||release==='spinner'
const complete=spinner||release==='complete'
const confirmation=complete||release==='confirmation'
const styles=confirmation||release==='styles'
const delivery=release==='inquiry'||styles
if(delivery){
  actions.push('inquiry-review','inquiry-deploy','inquiry-reopen','inquiry-verify','inquiry-resume')
  updates.inquiry={previous:'contacthero',folder:'real-ZI2qto',id:'cloud-5Jr4uG',digest:'61a75210fd7324f73ff198fcea7db4e037564be7b9d442549502f1f01df6a988'}
  actions.push('styles-deploy','styles-reopen','styles-verify')
  updates.styles={previous:'inquiry',folder:'real-we7KWQ',id:'cloud-Nkk1xf',digest:'596fea54de89ce14202d6a70da970dce9dc3a14380f92ed258098db53d661bbe'}
  actions.push('confirmation-deploy','confirmation-reopen','confirmation-verify')
  updates.confirmation={previous:'styles',folder:'real-dcYPoO',id:'cloud-7dj9Ap',digest:'f1f55f770ef8200604738b5132196553b25233ca881e929feeb0a12820620827'}
  actions.push('complete-deploy','complete-reopen','complete-verify')
  updates.complete={previous:'confirmation',folder:'real-pGYO2d',id:'cloud-BOls9E',digest:'fca6845bc170fe706ce13c0267f8fb2077d06c25180c37f1d9ba6c3804258fd2'}
  actions.push('spinner-deploy','spinner-reopen','spinner-verify')
  updates.spinner={previous:'complete',folder:'real-pRDQ6Q',id:'cloud-8sbpDN',digest:'81fdfef001b84d03eb0a4642f177d41fd30a808be16037309bbc245b3915b616'}
  actions.push('turnstile-deploy','turnstile-resume','turnstile-reopen','turnstile-verify')
  updates.turnstile={previous:'spinner',folder:'real-QzyhxZ',id:'cloud-9BARoZ',digest:'ce6c7475c2e35306611ae2a06c9e4d0415c79405dabfedcaacea5508794acad7'}
  actions.push('concise-deploy','concise-reopen','concise-verify')
  updates.concise={previous:'turnstile',folder:'real-WTrGsE',id:'cloud-DgaM6D',digest:'a14c812f438e1a7143f63dde497d46f264b689df68d311ecf819dbfa916089f0'}
  actions.push('submit-deploy','submit-reopen','submit-verify')
  updates.submit={previous:'concise',folder:'real-ukrONK',id:'cloud-VhdEL6',digest:'17d7c19fc105644fa12df04a1dae2ec0a5752fdaef960901051051987c7fe796'}
  actions.push('automatic-deploy','automatic-reopen','automatic-verify')
  updates.automatic={previous:'submit',folder:'real-ya2wyQ',id:'cloud-Dykg3U',digest:'bdbd0c4327d0ece934d806cbe658a5ee8aa10ea48fe7799f4e0551796707a174'}
  actions.push('inline-deploy','inline-reopen','inline-verify')
  updates.inline={previous:'automatic',folder:'real-IOi6tA',id:'cloud-rfE2SU',digest:'8785163732820853c6a42c3b8f204edceeb766de61fb902e7fd2ee3d78c26d11'}
  actions.push('mobile-deploy','mobile-reopen','mobile-verify')
  updates.mobile={previous:'inline',folder:'real-qU9ajs',id:'cloud-54elrP',digest:'042f1423a742737a8785cc402fd3247fcc554b2dca55cc83c66ec218c05ec3cc'}
  actions.push('sorting-deploy','sorting-reopen','sorting-verify')
  updates.sorting={previous:'mobile',folder:'real-zBt9on',id:'cloud-HeUZ8i',digest:'9402403988f4fb04857f06d286231abfaacee0de1e3bf68486dbb6e0563eb5bb'}
}
const update=updates[release]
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
    expect(app.session_duration==='24h'&&!policy.session_duration,'private trial 24h with inherited policy duration')
    record('worker-specific-access',{allTraffic:true,soleMember:true,alternativeLogins:false})
    return app
  }
  const app=await verifyApp()
  const scope=read(filename('policy'))
  expect(scope.team===org.auth_domain&&scope.audience===app.aud,'pinned public Access issuer and audience')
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
  const pendingFile=filename('inquiry-provisioned')
  let provisioned=delivery && existsSync(pendingFile)
  let activeDelivery=delivery && existsSync(filename('inquiry-live'))
  const widgetFile=filename('turnstile-provisioned')
  let widgetBound=turnstile&&existsSync(widgetFile)
  if(concise)expect(widgetBound,'retain existing widget')
  const widgetKeys=['TURNSTILE_SITE_KEY','TURNSTILE_SECRET']
  if(styles)expect(provisioned&&activeDelivery,'reuse existing notification settings')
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
      verified.mode=['INQUIRY_MODE','INQUIRY_ORIGIN'].every(k=>b.some(x=>x.name===k&&x.type==='plain_text'&&x.text===(k==='INQUIRY_MODE'?(activeDelivery?'access':'mock'):origin)))
      if(provisioned)verified.delivery=b.some(x=>x.name==='INQUIRY_DELIVERY'&&x.type==='secret_text')
      if(widgetBound)verified.widget=widgetKeys.every(name=>b.some(x=>x.name===name&&x.type==='secret_text'))
      verified.privateKey=b.some(x=>x.name==='INQUIRY_HASH_KEY'&&x.type==='secret_text')
      verified.closedSetup=!b.some(x=>x.name?.startsWith('CHIA_SETUP'))
    }
    record('bound resources',verified)
    return Object.values(verified).every(Boolean)&&b.length===(profile==='private'?(widgetBound?11:provisioned?9:8):7)
  }
  const db=read(filename('db')),bucket=site+'-media',route='/r2/buckets/'+bucket
  expect(db.name===site+'-db'&&idOk(db.id)&&read(filename('bucket')).name===bucket,'same target')
  await noPreview()
  expect(await settings(),'same bindings')
  const prior=read(filename((update?.previous??'real')+'-live')).version,active=await currentDeploy()
  const versionFile=filename((update?release:'bilingual')+'-live')
  const current=()=>existsSync(versionFile)?read(versionFile).version:null
  expect(active===prior||active===current()||provisioned&&active===read(pendingFile).version||
    widgetBound&&active===read(widgetFile).version,'known private deployment')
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
  const pack=read(filename((update?release:'bilingual')+'-build'))
  const folder=update?.folder??'real-ceytaa'
  const localBuild=join(root,'.local',folder,'chia-lin-5-astro')
  const packageId=update?.id??'cloud-wzOjNE',gateFile=filename('canary'),previous=prior
  const rechecked=recheck(localBuild,packageId)
  const digest=update?.digest??'89070a449229759264a6d296f6a7adad9b38ff58de4bdf3a50e66cb8a1bbba13'
  expect(pack.dir===folder&&pack.id===packageId&&pack.site===site&&pack.digest===rechecked.outputSHA256&&pack.digest===digest,'pinned original assets and guard')
  const packageRoot=join(localBuild,'.local',packageId,'prebuilt'),files=join(packageRoot,'.cloudflare/output/v1')
  const cfg=read(join(files,'workers/default/worker.config.json'))
  const required=['ASSETS','DB','IMAGES','INQUIRY_HASH_KEY','INQUIRY_MODE','INQUIRY_ORIGIN','MEDIA','SESSION']
  if(delivery)required.push('INQUIRY_DELIVERY')
  if(turnstile){
    required.push(...widgetKeys)
    expect(widgetKeys.every(name=>cfg.env[name]?.type==='secret'),'Turnstile secret declarations')
  }
  expect(read(join(files,'config.json')).settings.accountId===id&&cfg.name===site&&cfg.workersDev===false&&cfg.previewUrls===false&&!cfg.observability.enabled&&!cfg.logpush&&cfg.env.SESSION.id===read(filename(phase)).id&&cfg.env.DB.id===db.id&&cfg.env.MEDIA.name===bucket&&Object.keys(cfg.env).sort().join(',')===required.sort().join(',')&&cfg.env.INQUIRY_MODE.value===(delivery?'access':'mock')&&cfg.env.INQUIRY_ORIGIN.value===origin&&cfg.env.INQUIRY_HASH_KEY.type==='secret'&&(!delivery||cfg.env.INQUIRY_DELIVERY.type==='secret'),'approved private settings')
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
    expect(version!==read(gateFile).version&&version!==previous&&(!delivery||version!==read(pendingFile).version),'active build changed')
    if(turnstile)expect(widgetBound&&version!==read(widgetFile).version,'widget release active')
    save(versionFile,{version,phase,packageId})
    activeDelivery=delivery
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
      await gate(['/mix/briefing.webp','/_emdash/api/media/file/01MB0SK97D3GFC0RZ7P329X7FB.jpg','/sitemap.xml','/_emdash/api/setup/status','/_emdash/api/auth/dev-bypass','/catalog-order/',...(update?['/mix/product.js']:[]),...(styles?['/mix/contact-medicines.svg','/optimized/inner.css','/contact/','/api/inquiry-send/']:[])])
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
  if(update){
    // Frontfix preflight observed one additional published product on the private site.
    const expectedProducts=delivery||['frontfix','rfq','lightform','whitetoast','neutraltoast','contacthero'].includes(release)?176:175
    expect(start.products===expectedProducts&&start.published===expectedProducts&&start.categories===43&&start.media===223,'known catalogue')
    if(delivery){
      const result=await batch(['SELECT fingerprint, receipt, expires, lease, email, line, attempts FROM chia_inquiry LIMIT 0','SELECT bucket, hits, expires FROM chia_inquiry_limit LIMIT 0'])
      expect(result.length===2,'inquiry tables ready')
      if(mode==='inquiry-review'||mode===release+'-verify'){
        expect(w.subdomain.enabled && active===(mode==='inquiry-review'?prior:current()),'expected active site')
        if(mode===release+'-verify'){
          const url=base+scriptPath+'/content/v2'
          expected={url,method:'GET'}
          const r=await client.fetch(url,{method:'GET'},{timeoutInSeconds:45,maxRetries:0})
          expected=null
          expect(r.ok,'read deployed code '+r.status)
          const deployed=await r.text()
          for(const marker of ['INQUIRY_DELIVERY','Cf-Access-Jwt-Assertion','api.brevo.com/v3/smtp/email',
            'api.line.me/v2/bot/message/push',...(styles?['title page-banner','前往詢價','Continue to inquiry']:[]),
            ...(complete?['iq-complete','感謝您的來信，我們會盡快與您聯繫。','Form submitted.']:[])]){
            expect(deployed.includes(marker),'live delivery module')
          }
          if(confirmation)expect(!deployed.includes('私有站會實際寄送')&&!deployed.includes('Private site. Submitting'),'operator notice removed')
          if(spinner)expect(!deployed.includes('iq-omit')&&!deployed.includes('本次不附詢價清單')&&!deployed.includes('Send without my product list'),'inquiry list opt-out removed')
          if(turnstile)expect(widgetBound&&[...widgetKeys,'data-access','iq-challenge','challenges.cloudflare.com/turnstile/v0/siteverify'].every(k=>deployed.includes(k)),'shared verification module')
          if(concise)expect(!/勾選後由 Cloudflare|LINE 通知只顯示遮罩姓名|Turnstile checks for spam|A LINE alert includes/.test(deployed),'extra form copy removed')
          if(submitLabel)expect(deployed.includes('送出表單')&&deployed.includes('Submit form'),'submit label')
          if(automatic)expect(deployed.includes('iq-privacy')&&!deployed.includes('iq-consent'),'privacy notice without checkbox')
          if(inline)expect(['name','phone','email','message'].every(key=>deployed.includes('iq-error-'+key)),'inline form errors')
          expect(active===await currentDeploy(),'same live deployment')
          record('live inquiry module and provider URLs')
        }
        await gate(['/contact/','/api/inquiry-send/',...(release==='mobile'||sorting?['/mix/catalog-data.js','/optimized/home.css','/optimized/inner.css']:[]),
          ...(sorting?['/_emdash/admin/content/products','/api/catalog-order','/catalog-order/',
            '/_astro/admin-registry.DyoTKOeX.js','/_astro/editor-904eb2de.DZgozHdN.css','/_astro/inline.DpqQudMT.js','/_astro/OrderEditor.D9klW1Rt.js']:[])])
        return
      }
      if(mode==='turnstile-resume'){
        expect(widgetBound&&active===read(widgetFile).version&&!existsSync(versionFile),'only known Turnstile provisioning')
        await verifyApp()
        if(w.subdomain.enabled)await setHost(false)
        await invoke()
        await online(current())
        return
      }
      if(mode==='inquiry-resume'){
        expect(provisioned&&!activeDelivery&&active===read(pendingFile).version,'resume only provisioned worker')
        if(w.subdomain.enabled)await setHost(false)
        await invoke()
        await online(current())
        return
      }
    }
    if(mode===release+'-deploy'){
      expect(active===prior&&w.subdomain.enabled&&!existsSync(versionFile),'owned bilingual predecessor')
      await gate(['/mix/product.js',...(sorting?['/_emdash/admin/content/products','/api/catalog-order','/catalog-order/']:[])])
      await verifyApp()
      expect(await currentDeploy()===prior,'unchanged private revision')
      if(['frontfix','rfq','lightform','whitetoast','neutraltoast','contacthero'].includes(release)){
        const [[editing]]=await batch(["SELECT count(*) AS active,round((julianday(MAX(expires_at))-julianday('now'))*86400) AS secondsRemaining FROM _emdash_entry_locks WHERE julianday(expires_at)>julianday('now')"])
        record('editor locks',editing)
        // The operator confirmed this frontend-only update. Leave editor leases untouched.
      }
      if(mode==='turnstile-deploy'){
        expect(!widgetBound,'new private widget')
        const values=JSON.parse(readFileSync(0,'utf8'))
        expect(Object.keys(values).length===2&&widgetKeys.every(k=>/^[a-zA-Z0-9_-]{16,128}$/.test(values[k]??'')),'only widget credentials')
        const secrets=Object.fromEntries(widgetKeys.map(name=>[name,{name,type:'secret_text',text:values[name]}]))
        await call('add widget bindings only',scriptPath+'/secrets-bulk','PATCH',{secrets})
        const version=await currentDeploy()
        expect(version!==prior,'new binding version')
        save(widgetFile,{version})
        widgetBound=true
        expect(await settings(),'widget bindings with existing delivery')
        await verifyApp()
        expect(await currentDeploy()===version,'unmodified widget version')
      }
      if(delivery&&!styles){
        expect(!provisioned&&!activeDelivery,'first delivery setup')
        const v=JSON.parse(readFileSync(0,'utf8'))
        const {configuration}=await import('../src/inquiry/notify.ts')
        const text=JSON.stringify({...v,team:org.auth_domain,audience:app.aud})
        expect(!!configuration(new URL(origin),false,{INQUIRY_HASH_KEY:'0'.repeat(32),INQUIRY_MODE:'access',INQUIRY_DELIVERY:text,INQUIRY_ORIGIN:origin})?.access,'valid operator settings')
        await call('set dedicated delivery secret',scriptPath+'/secrets','PUT',{name:'INQUIRY_DELIVERY',type:'secret_text',text})
        const version=await currentDeploy()
        expect(version!==prior,'provisioned existing version')
        save(pendingFile,{version})
        provisioned=true
        expect(await settings(),'only delivery secret added')
        await verifyApp()
      }
      await setHost(false)
      await invoke()
    }else expect(active===current()&&!w.subdomain.enabled,'known closed frontend release')
    verifyWorker(await call('closed for frontend update',workerByName))
    await online(current())
    return
  }
  const {migration}=await import('./bilingual-copy.mjs')
  const {before,write,verify}=migration(false,mode==='review'?'all':'news')
  const check=async list=>{
    const rows=await batch(list)
    expect(rows.every(r=>r[0].ok===1),'matching published versions with no locks')
  }
  expect(start.products===175&&start.published===175&&start.categories===43&&start.media===223,'existing private catalogue')
  if(mode==='review'){
    expect(active===prior&&w.subdomain.enabled&&!existsSync(versionFile),'unchanged predecessor')
    const items=before.map(x=>typeof x==='string'?{sql:x}:x).map(x=>({...x,sql:x.sql.replace("json('blocked')",'0')}))
    const tests=await batch(items)
    record('comparisons',tests.map(t=>t[0].ok))
    if(!tests[0][0].ok)record('editing',(await batch(["SELECT collection,count(*) n,round((julianday(MAX(expires_at))-julianday('now'))*86400) as secondsRemaining FROM _emdash_entry_locks WHERE julianday(expires_at)>julianday('now') GROUP BY collection"]))[0])
    expect(tests.every(x=>x[0].ok===1),'targeted versions matched')
    return
  }
  if(mode==='home'||mode==='home-status'){
    expect(active===current()&&w.subdomain.enabled,'known private bilingual version')
    const home=migration(false,'home')
    const tests=await batch(home.before.map(x=>typeof x==='string'?{sql:x}:x).map(x=>({...x,sql:x.sql.replace("json('blocked')",'0')})))
    record('homepage lock and version',tests.map(t=>t[0].ok))
    if(!tests[0][0].ok)record('active editor',(await batch(["SELECT round((julianday(MAX(expires_at))-julianday('now'))*86400) as secondsRemaining FROM _emdash_entry_locks WHERE collection='homepages'"]))[0])
    if(mode==='home-status')return
    expect(tests.every(x=>x[0].ok===1),'no active homepage lock or change')
    await batch([...home.before,...home.write,...home.verify])
    await check(home.verify)
    record('home copy applied',true)
    return
  }
  if(mode==='deploy'){
    expect(active===prior&&w.subdomain.enabled&&!existsSync(versionFile),'one-time transition')
    await check(before)
    await gate()
    await setHost(false)
    await verifyApp()
    await check(before)
    await invoke()
  }else expect(active===current()&&w.subdomain.enabled===(mode==='check'),'known new version')
  if(mode!=='check'){
    verifyWorker(await call('closed for transfer',workerByName))
    expect(await currentDeploy()===current()&&await settings(),'private update')
    await verifyApp()
    if(mode==='deploy'){
      const r=await batch([...before,...write,...verify])
      expect(r.length===38,'atomic news revision migration')
      record('updated news revisions',9)
    }
    await check(verify)
    const end=await counts()
    expect(end.revisions===start.revisions+(mode==='deploy'?9:0)&&end.products===start.products&&end.categories===start.categories&&end.media===start.media,'old revisions retained, catalogue unchanged')
    await online(current())
  }else{
    await check(verify)
    await gate()
  }
}
if(import.meta.main){
  try{
    assert.equal(process.argv.length,4)
    assert(process.argv[3]==='trial'&&actions.includes(mode))
    assert(realpathSync.native(cwd)===cwd&&readdirSync(cwd).length===0)
    if(process.env.P6A_CONTROLLER==='1'){
      try{await execute();proof.complete=true}
      catch(e){proof.failedAt=step;proof.type=e.name;proof.lines=e.stack?.match(/bilingual-[a-z]+\.mjs:\d+/g)?.slice(0,4);proof.source=e.stack?.match(/bilingual-cloud\.mjs:\d+/)?.[0]??'cf'}
      console.log(JSON.stringify(proof))
    }else{
      for(const d of [out,dir]){mkdirSync(d,{recursive:true});assert.equal(realpathSync.native(d),d)}
      const input=mode==='inquiry-deploy'?JSON.stringify((await import('./saved-delivery.mjs')).savedDelivery()):
        mode==='turnstile-deploy'?JSON.stringify(await (await import('./saved-delivery.mjs')).checkedTurnstile()):undefined
      const r=spawnSync(process.execPath,[import.meta.filename,mode,process.argv[3]],{cwd,env:{...isolatedEnv(),CLOUDFLARE_API_RETRY:'0',
        P6A_CONTROLLER:'1'},input,encoding:'utf8',stdio:[input?'pipe':'ignore','pipe','pipe'],windowsHide:true,timeout:mode==='enroll'?920000:750000})
      assert.equal(r.status,0)
      const result=JSON.parse(r.stdout)
      assert(result.mode===mode&&result.site===site)
      const name=site+'-'+mode+'-'+Date.now()+'.json'
      save(join(out,name),result)
      console.log(name,JSON.stringify({...result,ingress:undefined}))
      if(!result.complete)process.exitCode=1
    }
  }catch(e){console.error('Stopped; verify state before any further action',e.stack?.match(/bilingual-cloud\.mjs:\d+/)?.[0]??'');process.exitCode=1}
}
