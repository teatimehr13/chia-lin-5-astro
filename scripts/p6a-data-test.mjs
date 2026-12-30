// Local D1 only. Reuse the checked Phase 5 Worker artifacts, never their state.
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { randomBytes, createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, basename } from 'node:path'
import assert from 'node:assert/strict'
import { scan } from './p5-cloud-check.mjs'
import { checkInit, startupSQL } from './p5-init.mjs'
import { seedPlan, preflightSql, expectedTotals, verifySql } from './p6a-data.mjs'

import sharp from 'sharp'
import { checkWrites } from './p6a-data-write.mjs'

const root=resolve(import.meta.dirname,'..')
const origin='https://preview.example.invalid'
const port=4860
const local=resolve(root,'.local/p6a-c')
const evidence=resolve(root,'evidence/6a/c')
const sha=data=>createHash('sha256').update(data).digest('hex')
const json=path=>JSON.parse(readFileSync(path))
const ddl=checkInit()
const statements=startupSQL.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean)
assert.equal(statements.length,7)
const profiles={}
for(const key of ['bootstrap','free']){
  const info=json(resolve(root,'evidence/5/cloud-'+key+'.json'))
  assert.match(info.id,/^cloud-[a-zA-Z0-9]{6}$/)
  assert(info.phase===(key==='bootstrap'?'bootstrap':'private'))
  assert(info.plan==='free'&&info.ingress==='none'&&!info.workersDev&&!info.previewUrls&&!info.deployAuthorized)
  assert(info.transport==='off'&&info.email==='off')
  assert.deepEqual(info.init,ddl)
  const base=resolve(root,'.local',info.id)
  const files=resolve(base,'prebuilt/.cloudflare/output/v1')
  const data=json(resolve(base,'manifest.json'))
  const scanned=scan(files)
  assert.equal(scanned.outputSHA256,info.outputSHA256)
  assert.equal(data.origin,origin)
  assert.equal(readFileSync(resolve(base,'after-setup.sql'),'utf8'),startupSQL)
  const dir=resolve(files,'workers/default')
  const config=json(resolve(dir,'worker.config.json'))
  assert.equal(config.name,'chia-lin-trial-dry')
  const prefix='workers/default/bundle/'
  const entry=prefix+config.manifest.mainModule
  const modules=[entry,...Object.keys(scanned.manifest).filter(n=>n.startsWith(prefix)&&n!==entry)]
    .map(name=>({type:'ESModule',path:resolve(files,name)}))
  profiles[key]={config,modules,dir,sha256:scanned.outputSHA256}
}
mkdirSync(local,{recursive:true})
mkdirSync(evidence,{recursive:true})
const state=mkdtempSync(resolve(local,'db-'))
const report={start:new Date(),lab:basename(state),node:process.version,port,ddl,network:'loopback only',outbound:0,
  artifacts:Object.fromEntries(Object.entries(profiles).map(([k,v])=>[k,v.sha256])),complete:false}
const deny=()=>{report.outbound++;return new Response(null,{status:403})}
async function run(mode,dataset,fn){
  const {config,modules,dir}=profiles[mode]
  const bindings=mode==='bootstrap'?{CHIA_SETUP_SECRET:randomBytes(32).toString('hex'),CHIA_SETUP_UNTIL:new Date(Date.now()+600000).toISOString()}:{}
  const mf=new Miniflare(convertV4MiniflareOptions({
    host:'127.0.0.1',port,cf:false,telemetry:{enabled:false},resourcePersistencePath:state,
    workers:[
      {name:'gate',modules:true,serviceBindings:{SITE:'site'},outboundService:deny,
        script:"export default {fetch(r,e){const req=new Request(r);req.headers.set('Host',new URL(r.url).host);return e.SITE.fetch(req)}}"},
      {name:'site',modulesRoot:resolve(dir,'bundle'),modules,compatibilityDate:config.compatibilityDate,
        compatibilityFlags:config.compatibilityFlags,bindings,d1Databases:{DB:'data-lab-'+dataset},r2Buckets:{MEDIA:'data-lab-'+dataset},
        kvNamespaces:{SESSION:'empty-'+dataset+mode},outboundService:deny}
    ]
  }))
  try{
    const db=await mf.getD1Database('DB','site')
    const call=(path,options={})=>mf.dispatchFetch(origin+path,{redirect:'manual',...options})
    await fn(db,call,bindings,mf)
  }finally{await mf.dispose()}
}
const count=(db,table)=>db.prepare('SELECT count(*) n FROM '+table).first('n')
const batch=(db,sql)=>db.batch(sql.map(q=>db.prepare(q)))

const mediaId='01KEZZZZZZP6AF100000000001',key='trial-swatch.png'
const sampleUri='/_emdash/api/media/file/'+key
async function installSwatch(db,mf,call){
  // A generated constant-colour PNG is fixture data only. Never read an image.
  const bytes=await sharp({create:{width:1000,height:760,channels:3,background:'#1d5a62'}}).png().toBuffer()
  const bucket=await mf.getR2Bucket('MEDIA','site')
  await bucket.put(key,bytes,{httpMetadata:{contentType:'image/png'}})
  const contentHash='sha1:'+createHash('sha1').update(bytes).digest('hex')
  await db.prepare(`INSERT INTO media(id,filename,mime_type,size,width,height,storage_key,author_id,content_hash)
    VALUES(?,?,'image/png',?,1000,760,?,(SELECT id FROM users WHERE role=50),?)`)
    .bind(mediaId,key,bytes.length,key,contentHash).run()
  const res=await call(sampleUri)
  assert.equal(res.status,404)
  await res.arrayBuffer()
  return {bytes:bytes.length,sha256:sha(bytes),beforePublish:res.status}
}
async function publicReads(call,record,all){
  const read=async path=>{
    const res=await call(path)
    assert.equal(res.status,200,path)
    assert.match(res.headers.get('x-robots-tag')??'',/noindex/,path)
    return res
  }
  if(record.image){
    const res=await call(sampleUri)
    assert.equal(res.status,200)
    assert.equal(sha(Buffer.from(await res.arrayBuffer())),record.image.sha256)
    record.image.afterPublish=res.status
  }
  const number=n=>String(n).padStart(3,'0')
  const each=(n,f)=>Array.from({length:n},(_,i)=>f(i+1))
  const expected=[],index={}
  for(const prefix of ['','/en']){
    const path=prefix+'/index.json'
    const list=await (await read(path)).json()
    assert.equal(list.length,175)
    for(const [i,row] of list.entries()){
      const suffix=number(i+1)
      assert.equal(row.code,'TRIAL-'+suffix)
      assert.equal(row.slug,'trial-product-'+suffix)
      assert.equal(row.title,(prefix?'Trial sample ':'演練樣品 ')+suffix)
      assert.equal(row.url,prefix+'/drug/'+row.slug+'/')
      const categories=[i%43+1,...((i+1)%7===0?[(i+1)%43+1]:[])].sort((a,b)=>a-b)
      assert.deepEqual(row.categories.map(c=>c.slug),categories.map(n=>'trial-category-'+number(n)))
    }
    index[path]={entries:list.length,sha256:sha(JSON.stringify(list))}
    const news=prefix?'/latest-news/':'/news/'
    expected.push(...['/','/products/',news,prefix?'/contact-us/':'/contact/',prefix?'/privacy/':'/privacy-policy/',
      ...each(175,i=>'/drug/trial-product-'+number(i)+'/'),...each(43,i=>'/products/trial-category-'+number(i)+'/'),
      ...each(6,i=>'/trial-news-'+number(i)+'/'),...each(4,i=>news+'category/trial-topic-'+number(i)+'/')
    ].map(s=>prefix+s))
  }
  const sitemap=await (await read('/sitemap.xml')).text()
  const links=[...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>{
    const url=new URL(m[1])
    assert.equal(url.origin,origin)
    return url.pathname
  })
  assert.equal(links.length,466)
  assert.deepEqual([...links].sort(),expected.sort())
  const pages=all?links:links.filter(path=>!path.includes('/drug/')&&!path.includes('/products/trial-')||/(?:001|043|175)\/$/.test(path))
  let successful=0
  for(const path of pages){
    const html=await (await read(path)).text()
    assert(html.includes('演練目錄')||html.includes('catalogue@example.invalid'),path)
    if(path==='/'||path==='/en/')assert(html.includes(path==='/'?'合成商品測試目錄':'Synthetic sample catalogue'))
    if(path.includes('/drug/')){
      assert(html.includes('TRIAL-'+path.slice(-4,-1)),path)
      if(record.image)assert(html.includes(key),path)
    }
    successful++
  }
  const extra=['/products/?q=TRIAL-175','/en/products/?catalog_page=15','/news/?news_page=2','/en/latest-news/?news_page=2']
  for(const path of extra)await (await read(path)).text()
  const refused=['/drug/trial-product-176/','/products/trial-category-044/','/en/trial-news-007/','/en/products/?catalog_page=16']
  for(const path of refused){
    const res=await call(path)
    assert.equal(res.status,404,path)
    await res.text()
  }
  return {index,sitemap:links.length,urlsSHA256:sha(JSON.stringify(expected)),html200:successful,extra200:extra,expected404:refused,noindex:true}
}

const files=['scripts/p6a-data.mjs','scripts/p6a-data-test.mjs','scripts/p6a-data-write.mjs','cms/seed.json',
  'src/approval/reference.mjs','src/approval/version.mjs','src/approval/guard.mjs','src/approval/code.mjs','package-lock.json']
const source=()=>Object.fromEntries(files.map(f=>[f,sha(readFileSync(resolve(root,f)))]))
report.files=source()
report.runs=[]
assert.equal(process.argv.length,2)
assert.throws(()=>seedPlan({mediaId:"invalid' id"}))
assert.throws(()=>seedPlan({adminId:'unsupported'}))
for(const mode of ['empty-media','shared-media']){
  const opts=mode==='shared-media'?{mediaId}:{}
  const record={mode}
  report.runs.push(record)
  console.log('Bootstrap',mode)
  await run('bootstrap',mode,async(db,call,bindings)=>{
    const empty=await count(db,"sqlite_schema WHERE name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'")
    assert.equal(empty,0)
    const setup=await call('/_emdash/api/setup',{method:'POST',headers:{origin,'Content-Type':'application/json',
      'X-EmDash-Request':'1','X-Chia-Setup':bindings.CHIA_SETUP_SECRET},body:JSON.stringify({title:'Synthetic trial',includeContent:false})})
    assert.equal(setup.status,200)
    assert((await setup.json()).data.seedComplete)
    assert.equal(await count(db,'users'),0)
    assert.equal(await count(db,'_emdash_collections'),7)
    assert.equal(await count(db,'_emdash_fields'),82)
    // Stand-in on this new local DB only. No passkey or authenticated account.
    await batch(db,[
      "INSERT INTO users(id,email,name,role,email_verified) VALUES ('01KEZZZZZZP6AX100000000001','mock@example.invalid','Offline tester',50,1)",
      "INSERT INTO options(name,value) VALUES ('emdash:setup_complete','true')"
    ])
    record.bootstrap={empty,collections:7,fields:82,admin:'synthetic row only',credentialsCreated:0,login:false}
  })
  await run('free',mode,async(db,call,bindings,mf)=>{
    assert((await batch(db,statements)).every(r=>r.success))
    if(opts.mediaId)record.image=await installSwatch(db,mf,call)
    const plan=seedPlan(opts)
    assert.deepEqual(plan,seedPlan(opts))
    assert.equal(await db.prepare(preflightSql(opts)).first('ready'),1)
    assert.equal(await db.prepare(preflightSql({mediaId:'wrong-image'})).first('ready'),0)
    record.rejected=[]
    for(const [kind,bad] of [
      ['second user',["INSERT INTO users(id,email,role) VALUES ('another','another@example.invalid',50)",...plan]],
      ['disabled admin',["UPDATE users SET disabled=1",...plan]],
      ['locked',["INSERT INTO chia_reference_write(id,token) VALUES (1,'fixture')",...plan]],
      ['missing media',seedPlan({mediaId:'absent'})],
      ['late failure',[...plan.slice(0,-1),"SELECT json('abort-injected')",plan.at(-1)]],
      ['mismatched live row',[...plan.slice(0,-1),"UPDATE ec_products SET title_en='error' WHERE code='TRIAL-001'",plan.at(-1)]]
    ]){
      await assert.rejects(batch(db,bad),/malformed JSON/i)
      assert.equal(await db.prepare(preflightSql(opts)).first('ready'),1)
      assert.equal(await count(db,'revisions'),0)
      record.rejected.push(kind)
    }
    const result=await batch(db,plan)
    assert.equal(result.length,plan.length)
    assert(result.every(r=>r.success))
    const totals=await db.prepare(verifySql).first()
    assert.deepEqual(totals,expectedTotals(opts))
    assert.equal(await db.prepare(preflightSql(opts)).first('ready'),0)
    await assert.rejects(batch(db,plan),/malformed JSON/i)
    assert.deepEqual(await db.prepare(verifySql).first(),totals)
    record.rejected.push('repeat into populated database')
    assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0)
    const sum=key=>result.reduce((n,r)=>n+r.meta[key],0)
    record.seed={statements:plan.length,restBodyBytes:Buffer.byteLength(JSON.stringify({batch:plan.map(sql=>({sql}))})),
      maxStatementBytes:Math.max(...plan.map(q=>Buffer.byteLength(q))),sha256:sha(JSON.stringify(plan)),totals,foreignKeyErrors:0,
      rowsRead:sum('rows_read'),rowsWritten:sum('rows_written')}
    console.log('Batch verified',mode)
    record.front=await publicReads(call,record,!!opts.mediaId)
    console.log('Routes',record.front.html200)
    record.writes=await checkWrites(db,call,!!opts.mediaId)
    console.log('Write protection',record.writes)
  })
}
assert.deepEqual(report.runs[0].front.index,report.runs[1].front.index)
assert.equal(report.outbound,0)
assert.deepEqual(report.files,source())
report.end=new Date()
report.complete=true
writeFileSync(resolve(evidence,report.lab+'.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log('Completed',report.lab)
