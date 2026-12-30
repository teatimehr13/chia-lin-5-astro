// Run the actual offline bundles against independent, disposable, blank local databases.
import {Miniflare,convertV4MiniflareOptions,Log,LogLevel} from 'miniflare'
import {randomBytes} from 'node:crypto'
import {join,basename} from 'node:path'
import {readFileSync as read,mkdirSync,mkdtempSync} from 'node:fs'
import assert from 'node:assert/strict'
import {root,dig,bytes,verify,path,save} from './p6a-independent-pack.mjs'

const id=process.argv[2]
const {result,packs,origin}=verify(id)
const setup=randomBytes(32).toString('hex')
const meter=bytes('scripts/p6a-independent-meter.mjs').toString()
const dest=join(root,'.local/p6a-independent')
mkdirSync(dest,{recursive:true})
const state=mkdtempSync(join(path('.local/p6a-independent'),'boot-'))
const report={
  startedUTC:new Date(),source:dig(read(import.meta.filename)),meter:dig(meter),pack:result,node:process.version,
  localOnly:true,scope:'Empty local D1 per case, native D1 methods, valid random setup header only in local simulation. No Access, login, TLS, CPU or remote resource test.',
  runs:[],outside:0,complete:false
}
const deny=()=>{report.outside++;return new Response(null,{status:403})}
const gate="export default {fetch(r,e){const q=new Request(r);q.headers.set('Host',new URL(q.url).host);return e.SITE.fetch(q)}}"
const status='/_emdash/api/setup/status', admin='/_emdash/admin/setup', auth='/_emdash/api/auth/me'
const counts=async db=>{
  const [info]=await db.prepare("SELECT COUNT(*) AS objects, SUM(type='table') AS tables FROM sqlite_schema WHERE name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'").all().then(r=>r.results)
  return {objects:info.objects,tables:info.tables||0}
}
async function scenario(key,phase,requests,{limit=0,unwrapped=false,stale=false}={}){
  const item={key,phase,limit,unwrapped,stale,steps:[]}
  report.runs.push(item)
  const {cfg,destination,prefix,files}=packs[phase]
  const dir=path(destination,prefix.slice(0,-1)),entry=prefix+cfg.manifest.mainModule
  const modules=[entry,...files.filter(k=>k!==entry)].map(k=>({type:'ESModule',path:path(destination,k)}))
  if(!unwrapped)modules.unshift({type:'ESModule',path:join(dir,'counter-only.mjs'),contents:meter})
  const bindings={
    ...(phase==='bootstrap'||stale?{CHIA_SETUP_SECRET:setup,CHIA_SETUP_UNTIL:new Date(Date.now()+600000).toISOString()}:{}),
    ...(phase==='private'?{INQUIRY_ORIGIN:origin,INQUIRY_MODE:'mock',INQUIRY_HASH_KEY:randomBytes(32).toString('hex')}:{}),
    ...(!unwrapped?{LOCAL_D1_LIMIT:String(limit)}:{})
  }
  const mf=new Miniflare(convertV4MiniflareOptions({
    host:'127.0.0.1',port:4881,cf:false,telemetry:{enabled:false},log:new Log(LogLevel.NONE),
    resourcePersistencePath:join(state,key),
    workers:[
      {name:'local-gate',modules:true,script:gate,serviceBindings:{SITE:'test'},outboundService:deny},
      {name:'test',modules,modulesRoot:dir,compatibilityDate:cfg.compatibilityDate,compatibilityFlags:cfg.compatibilityFlags,
        bindings,d1Databases:{DB:'blank'},kvNamespaces:{SESSION:'fresh'},r2Buckets:{MEDIA:'blank'},images:{binding:'IMAGES'},outboundService:deny}
    ]
  }))
  try{
    const db=await mf.getD1Database('DB','test')
    item.before=await counts(db)
    assert.equal(item.before.objects,0)
    for(const [route,authorized,expected,method='GET'] of requests){
      const headers={origin}
      if(authorized)headers['x-chia-setup']=setup
      let body
      if(method==='POST'){
        headers['x-emdash-request']='1'
        headers['content-type']='application/json'
        body=JSON.stringify({title:'Offline trial sample',includeContent:false})
      }
      const res=await mf.dispatchFetch(origin+route,{method,headers,body,redirect:'manual'})
      const data=await res.text()
      const d=JSON.parse(res.headers.get('x-local-summary'))
      const step={route,authorized,method,status:res.status,bodyBytes:Buffer.byteLength(data),
        noindex:/noindex/i.test(res.headers.get('x-robots-tag')),noStore:/no-store/i.test(res.headers.get('cache-control')),
        counts:await counts(db),d}
      item.steps.push(step)
      if(expected)assert.equal(res.status,expected)
      assert(step.noindex)
      if(res.status===403&&phase==='bootstrap'&&!unwrapped){
        assert.equal(step.counts.objects,0)
        assert.equal(d.attempts,0)
      }
      if(route===status&&res.status===200)assert.equal(JSON.parse(data).data.needsSetup,true)
      if(unwrapped)assert.equal(d,null)
      else {
        assert(d)
        // An HTML response can be streaming while a dispatched operation is still in flight.
        d.pendingAtHeaders=d.attempts-d.returned-d.stopped-d.errors.length
        assert(d.pendingAtHeaders>=0)
        assert.equal(d.attempts,Object.values(d.methods).reduce((a,b)=>a+b,0))
        if(!d.errors.some(([,m])=>m==='batch')&&!d.stopped&&!d.pendingAtHeaders)
          assert.equal(d.results,d.returned+d.batches.reduce((a,b)=>a+b-1,0))
      }
      console.log(key,route,res.status,d?.attempts,d?.returned,d?.results,d?.errors.length,d?.stopped,step.counts)
    }
  }finally{await mf.dispose()}
}
const begin='/_emdash/api/setup'
const guarded=!['p6a-giefQS','p6a-psc5wg'].includes(id)
try{
  await scenario('postFirst','bootstrap',[[begin,true,null,'POST']])
  await scenario('postCeiling','bootstrap',[[begin,true,null,'POST']],{limit:1000})
  if(guarded)await scenario('nonSetup','bootstrap',[
    ['/',false,403],['/en/',false,403],[auth,false,403],['/products/',false,403],['/index.json',false,403],
    ['/sitemap.xml',false,403],['/_emdash/admin/',false,403],['/catalog-order/',false,403],
    [admin,false,403],[status,false,403],[begin,false,403,'POST'],[begin+'/admin',false,403,'POST'],
    [begin+'/admin/verify',false,403,'POST'],['/',true,403],[auth,true,403]
  ])
  await scenario('status','bootstrap',[[status,false,403],[status,true,200],[status,true,200]])
  await scenario('control','bootstrap',[[status,true,200]],{unwrapped:true})
  await scenario('admin','bootstrap',[[admin,true],[status,true,200]])
  await scenario('home','bootstrap',[['/',false],[status,true,200]])
  await scenario('homeControl','bootstrap',[['/',false]],{unwrapped:true})
  await scenario('homeCeiling','bootstrap',[['/',false]],{limit:1000})
  await scenario('identity','bootstrap',[[auth,false],[status,true,200]])
  await scenario('private','private',[[status,true,403],[admin,true,403],['/_emdash/api/auth/dev-bypass',false,403],[auth,false]],{stale:true})
  await scenario('misboundPrivate','private',[['/',false]],{limit:1000})
  await scenario('halfway','bootstrap',[[status,true]],{limit:500})
  await scenario('late','bootstrap',[[status,true]],{limit:995})
  assert.equal(report.outside,0)
  report.complete=true
}finally{
  report.finishedUTC=new Date()
  save(basename(state)+'-'+id,report)
  console.log('Saved',basename(state),id,report.complete)
}
