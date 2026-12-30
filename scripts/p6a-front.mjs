// Local only. No account state, URLs or existing lab accepted as inputs.
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {randomBytes,createHash} from 'node:crypto'
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve,basename} from 'node:path'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {scan} from './p5-cloud-check.mjs'
import {checkInit,startupSQL} from './p5-init.mjs'
import {seedPlan,preflightSql,expectedTotals,verifySql} from './p6a-data.mjs'
import {variant} from '../src/images/pictures.ts'
import {verifySeo} from './p6a-front-seo.mjs'
import {inspect} from './p6a-front-browser.mjs'

const root=resolve(import.meta.dirname,'..')
const tag=process.argv[2]
assert.equal(process.argv.length,3)
assert.match(tag,/^p6a-[a-zA-Z0-9]{6}$/)
const dir=resolve(root,'.local',tag)
const read=p=>readFileSync(p,'utf8')
const json=p=>JSON.parse(read(p))
const trial=json(resolve(dir,'trial.json'))
const {origin}=trial
assert(trial.base===tag&&trial.offline===true&&trial.site==='chia-lin-trial-p6a')
assert.equal(origin,'https://chia-lin-trial-p6a.offline6a.workers.dev')
const local=resolve(root,'.local/p6a-e')
mkdirSync(local,{recursive:true})
const state=mkdtempSync(resolve(local,'front-'))
const folder=resolve(root,'evidence/6a/e',basename(state))
mkdirSync(folder,{recursive:true})
const sha=data=>createHash('sha256').update(data).digest('hex')
const files=['p6a-data','p6a-front','p6a-front-browser','p6a-front-seo']
const sources=()=>Object.fromEntries(files.map(f=>[f,sha(readFileSync(resolve(root,'scripts',f+'.mjs')))]))
const report={tag,lab:basename(state),start:new Date(),node:process.version,origin,port:4870,source:trial.staged,
  scripts:sources(),artifacts:{},complete:false,outbound:0}
const save=()=>writeFileSync(resolve(folder,'results.json'),JSON.stringify(report,null,2)+'\n')
const deny=()=>{report.outbound++;return new Response(null,{status:403})}
const run=async(key,fn)=>{
  const pack=trial.reports[key]
  assert.match(pack.id,/^cloud-[a-zA-Z0-9]{6}$/)
  assert(pack.phase===key&&pack.plan==='free'&&pack.ingress==='none'&&pack.transport==='off'&&pack.email==='off')
  assert(!pack.deployAuthorized&&!pack.workersDev&&!pack.previewUrls&&!pack.staleInputs.length)
  assert.equal(pack.sourceSHA256,report.source)
  assert.deepEqual(pack.init,checkInit())
  const base=resolve(dir,'chia-lin-5-astro/.local',pack.id)
  assert.equal(read(resolve(base,'after-setup.sql')),startupSQL)
  const output=resolve(base,'prebuilt/.cloudflare/output/v1')
  const {manifest,outputSHA256}=scan(output)
  assert.equal(outputSHA256,pack.outputSHA256)
  report.artifacts[key]=outputSHA256
  const worker=resolve(output,'workers/default')
  const config=json(resolve(worker,'worker.config.json'))
  assert(config.name===trial.site&&!config.workersDev&&!config.previewUrls)
  const prefix='workers/default/bundle/',main=prefix+config.manifest.mainModule
  const modules=[main,...Object.keys(manifest).filter(n=>n.startsWith(prefix)&&n!==main)]
    .map(name=>({type:'ESModule',path:resolve(output,name)}))
  const bindings=key==='bootstrap'?{CHIA_SETUP_SECRET:randomBytes(32).toString('hex'),CHIA_SETUP_UNTIL:new Date(Date.now()+600000).toISOString()}:
    {INQUIRY_MODE:'mock',INQUIRY_ORIGIN:origin,INQUIRY_HASH_KEY:randomBytes(32).toString('hex')}
  if(key==='private'){
    assert.equal(config.env.INQUIRY_MODE.value,'mock')
    assert.equal(config.env.INQUIRY_ORIGIN.value,origin)
  }
  const mf=new Miniflare(convertV4MiniflareOptions({
    host:'127.0.0.1',port:report.port,cf:false,telemetry:{enabled:false},resourcePersistencePath:state,
    workers:[
      {name:'gate',modules:true,serviceBindings:{SITE:'site'},outboundService:deny,
        assets:{directory:resolve(worker,'assets'),binding:'ASSETS',routerConfig:{has_user_worker:true}},
        script:"export default {fetch(r,e){const req=new Request(r);req.headers.set('Host',new URL(r.url).host);return e.SITE.fetch(req)}}"},
      {name:'site',modulesRoot:resolve(worker,'bundle'),modules,compatibilityDate:config.compatibilityDate,
        compatibilityFlags:config.compatibilityFlags,bindings,d1Databases:{DB:'front-trial'},r2Buckets:{MEDIA:'front-trial'},
        images:{binding:'IMAGES'},kvNamespaces:{SESSION:'empty-'+key},outboundService:deny}
    ]
  }))
  try{
    const db=await mf.getD1Database('DB','site')
    const call=(path,options={})=>{
      assert.match(path,/^\/(?!\/)/)
      assert.equal(new URL(origin+path).origin,origin)
      return mf.dispatchFetch(origin+path,{...options,redirect:'manual'})
    }
    const batch=sql=>db.batch(sql.map(q=>db.prepare(q)))
    await fn({db,call,bindings,mf,batch,manifest,output})
    assert.equal(scan(output).outputSHA256,outputSHA256)
  }finally{await mf.dispose()}
}
console.log(report.lab)
try{
  await run('bootstrap',async({db,call,bindings,batch})=>{
    assert.equal(await db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'").first('n'),0)
    const ready=await call('/_emdash/api/setup/status',{headers:{'X-Chia-Setup':bindings.CHIA_SETUP_SECRET}})
    assert.equal(ready.status,200)
    assert.equal((await ready.json()).data.needsSetup,true)
    const setup=await call('/_emdash/api/setup',{method:'POST',headers:{origin,'Content-Type':'application/json',
      'X-EmDash-Request':'1','X-Chia-Setup':bindings.CHIA_SETUP_SECRET},body:JSON.stringify({title:'Synthetic trial',includeContent:false})})
    assert.equal(setup.status,200)
    assert((await setup.json()).data.seedComplete)
    assert.equal(await db.prepare('SELECT count(*) n FROM users').first('n'),0)
    await batch([
      "INSERT INTO users(id,email,name,role,email_verified) VALUES ('01KEZZZZZZP6AX100000000001','mock@example.invalid','Offline tester',50,1)",
      "INSERT INTO options(name,value) VALUES ('emdash:setup_complete','true')"
    ])
    report.bootstrap={status:200,login:false,empty:true,admin:'synthetic row only'}
  })
  await run('private',async({db,call,mf,batch,manifest})=>{
    const ddl=startupSQL.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean)
    assert((await batch(ddl)).every(r=>r.success))
    const mediaId='01KEZZZZZZP6AF100000000001',key='trial-swatch.png'
    const bytes=await sharp({create:{width:1000,height:760,channels:3,background:'#1d5a62'}}).png().toBuffer()
    const bucket=await mf.getR2Bucket('MEDIA','site')
    await bucket.put(key,bytes,{httpMetadata:{contentType:'image/png'}})
    await db.prepare("INSERT INTO media(id,filename,mime_type,size,width,height,storage_key,author_id,content_hash) VALUES(?,?,'image/png',?,1000,760,?,(SELECT id FROM users WHERE role=50),?)")
      .bind(mediaId,key,bytes.length,key,'sha1:'+createHash('sha1').update(bytes).digest('hex')).run()
    const raw='/_emdash/api/media/file/'+key
    const thumb=variant(raw,320,85)
    const probes=report.probes=[]
    const probe=async(path,options={})=>{
      const r=await call(path,options)
      const body=Buffer.from(await r.arrayBuffer())
      const h=k=>r.headers.get(k)
      const row={path,method:options.method||'GET',condition:!!options.headers,status:r.status,robots:h('x-robots-tag'),cache:h('cache-control'),
        type:h('content-type'),etag:h('etag'),length:body.length,sha256:sha(body)}
      probes.push(row)
      console.log(path,row.status,row.robots,row.cache,row.type,body.length)
      assert.match(row.robots||'',/noindex/,path)
      return {row,body}
    }
    for(const path of [raw,thumb])assert.equal((await probe(path)).row.status,404)
    assert.equal(await db.prepare(preflightSql({mediaId})).first('ready'),1)
    const plan=seedPlan({mediaId})
    assert((await batch(plan)).every(r=>r.success))
    report.seed={sha256:sha(JSON.stringify(plan)),totals:await db.prepare(verifySql).first()}
    assert.deepEqual(report.seed.totals,expectedTotals({mediaId}))
    const asset=Object.keys(manifest).find(k=>k.startsWith('workers/default/assets/_astro/')&&k.endsWith('.js')).slice('workers/default/assets'.length)
    let sitemap
    for(const path of ['/',raw,thumb,'/robots.txt','/offline/','/en/offline/',asset,'/mix/catalog.js','/optimized/briefing.webp-1440.webp','/products/','/index.json','/en/index.json','/sitemap.xml']){
      const {row,body}=await probe(path)
      assert.equal(row.status,200)
      const fixed=Object.hasOwn(manifest,'workers/default/assets'+path+(path.endsWith('/')?'index.html':''))
      assert.match(row.cache||'',!fixed?/private.*no-store/:path===asset?/public.*31536000.*immutable/:/public.*max-age=0.*must-revalidate/)
      if(path==='/robots.txt')assert.equal(body.toString().trim(),'User-agent: *\nDisallow: /')
      if(path.endsWith('index.json'))assert.equal(JSON.parse(body).length,175)
      if(path==='/sitemap.xml')sitemap=body.toString()
      if(path===raw)assert.equal(row.sha256,sha(bytes))
      if(path===thumb){
        const {width,height,format}=await sharp(body).metadata()
        assert.equal(width,320)
        assert.equal(format,'webp')
        report.thumbnail={width,height,format,bytes:body.length}
      }
      if([raw,thumb,asset,'/mix/catalog.js'].includes(path)){
        assert(row.etag)
        const r=await call(path,{headers:{'If-None-Match':row.etag}})
        const length=(await r.arrayBuffer()).byteLength
        const check={path,condition:true,status:r.status,cache:r.headers.get('cache-control'),robots:r.headers.get('x-robots-tag'),length}
        probes.push(check)
        assert.equal(check.status,304)
        assert.equal(length,0)
        if(!fixed){
          assert.match(check.cache||'',/private.*no-store/)
          assert.match(check.robots||'',/noindex/)
        }
      }
    }
    assert.equal((await probe(thumb.replace('w=320','w=321'))).row.status,400)
    await verifySeo({call,report,sitemap})
    save()
    await inspect({report,folder,call,save})
  })
  assert.equal(report.outbound,0)
  assert.deepEqual(sources(),report.scripts)
  report.complete=true
}finally{
  report.end=new Date()
  save()
  console.log(report.lab,report.complete)
}
