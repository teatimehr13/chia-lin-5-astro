// Offline recovery only. Refuse unknown inputs before opening disposable local state.
// No user, account binding, original storage key, cookie or login is required.
import {spawnSync} from 'node:child_process'
import {readFileSync,realpathSync,mkdtempSync,writeFileSync,statSync} from 'node:fs'
import {join,resolve,basename} from 'node:path'
import {createHash,randomBytes} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {snapshot,contentBatch,mergeBatch,restorePlan} from './p6a-dr-model.mjs'
import {seedPlan} from './p6a-data.mjs'
import seed from '../cms/seed.json' with {type:'json'}
import {variant} from '../src/images/pictures.ts'

const root=resolve(import.meta.dirname,'..'),local=join(root,'.local')
const safe=p=>{assert(realpathSync.native(p)===p);return p}
const read=p=>readFileSync(safe(p))
const json=p=>JSON.parse(read(p))
const sha=(b,algorithm='sha256')=>createHash(algorithm).update(b).digest('hex')
const origin='https://chia-lin-trial-p6a.offline6a.workers.dev'
const build='p6a-7CEoue'
const tableCount="SELECT count(*) n FROM sqlite_schema WHERE type='table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'"
const tableNames=[...seed.collections.map(c=>'ec_'+c.slug),'revisions','_emdash_menus','_emdash_menu_items','media']
const empty=tableNames.map(name=>'(SELECT count(*) FROM '+name+')=0').join(' AND ')
const guard="SELECT CASE WHEN "+empty+" THEN 1 ELSE json('NONEMPTY') END AS checked"
const key='local-recovery.jpg', image='/_emdash/api/media/file/'+key
const checkNames=['_emdash_collections','_emdash_fields','users','credentials','chia_inquiry','chia_reference_write',...tableNames]
const readCounts=async db=>{
  const q=checkNames.map(name=>'(SELECT count(*) FROM '+name+') AS '+name)
  return db.prepare('SELECT ('+tableCount+') AS tables,'+q.join(',')).first()
}
const statements=(db,qs)=>db.batch(qs.map(s=>db.prepare(s)))
const roundtrip=async db=>{
  const batch=await statements(db,contentBatch)
  assert(batch.every(r=>r.success&&r.meta.rows_written===0))
  return snapshot(mergeBatch(batch.map(r=>r.results)))
}
function localOnly(){
  const db=new DatabaseSync(':memory:')
  try{
    db.exec('CREATE TABLE revisions(id,collection,entry_id,author_id,created_at,data)')
    db.exec('CREATE TABLE _emdash_menus(id,translation_group,locale,name,label,created_at,updated_at)')
    db.exec('CREATE TABLE _emdash_menu_items(id,translation_group,locale,menu_id,sort_order,type,custom_url,label,created_at)')
    for(const c of seed.collections)db.exec('CREATE TABLE ec_'+c.slug+
      '(id,translation_group,locale,slug,author_id,status,version,created_at,updated_at,published_at,live_revision_id,deleted_at,draft_revision_id,'+
      c.fields.map(f=>f.slug).join(',')+')')
    for(const q of seedPlan().slice(1,-1))db.prepare(q.replace('(SELECT id FROM users WHERE role=50 AND disabled=0)','NULL')).run()
    return snapshot(mergeBatch(contentBatch.map(sql=>db.prepare(sql).all())))
  }finally{db.close()}
}
let step='precheck'
async function run(state,mode){
  const started=new Date()
  const {Miniflare,convertV4MiniflareOptions}=await import('miniflare')
  const {default:sharp}=await import('sharp')
  const {startupSQL}=await import('./p5-init.mjs')
  const {recheck}=await import('./p5-cloud-check.mjs')
  const {fixture}=await import('./p6a-build.mjs')
  const staged=mode==='staged'
  function stagedFile(name,max){
    const p=safe(join(local,'p6a-dr-staged',name)),s=statSync(p)
    assert(s.isFile()&&s.size<=max&&s.nlink===1)
    return read(p)
  }
  const raw=staged?stagedFile('content.json',400000):Buffer.from(JSON.stringify(localOnly()))
  const jpeg=staged?stagedFile('sample.jpg',113793):await fixture('local-restore.jpg')
  assert.equal(jpeg.length,staged?113793:113955)
  assert.equal(sha(jpeg),staged?'1e96ba276b960a793a66788ef3f5bf0318d17c19746808e79e2f20b9a669a22a':'363436011b3ded576596fdb1d52b9f60bddd8335bef69734cc41787257f46409')
  const archive=JSON.parse(raw),content=snapshot(archive.rows)
  assert.deepEqual(archive,content)
  const {width,height,format}=await sharp(jpeg).metadata()
  assert(width&&height&&format==='jpeg')
  const commands=restorePlan(content,true).filter(q=>q.startsWith('INSERT INTO '))
  assert.equal(commands.length,15)
  for(const q of commands)assert(/^INSERT INTO (?:revisions|ec_[a-z_]+|_emdash_menu_items|_emdash_menus)\(/.test(q)&&!q.includes(';'))
  const report={started,node:process.version,mode,build,versions:{},outside:0,privateChecks:[],
    inputs:{contentBytes:raw.length,contentDigest:sha(raw),jpegBytes:jpeg.length,jpegSHA256:sha(jpeg),width,height,format,
      source:staged?'staged content.json and sample.jpg only':'generated locally, no cloud data'},
    runner:sha(read(import.meta.filename)),model:sha(read(join(root,'scripts/p6a-dr-model.mjs'))),
    content:{sha256:content.sha256,totals:content.totals},identityImported:false,sessionImported:false}
  const trial=json(join(local,build,'trial.json'))
  assert(trial.offline&&trial.base===build&&trial.origin===origin)
  const base=join(local,build,'chia-lin-5-astro')
  const versions={}
  for(const phase of ['bootstrap','private']){
    step='version-'+phase
    const info=trial.reports[phase],folder=join(base,'.local',info.id),dir=join(folder,'prebuilt/.cloudflare/output/v1')
    const version=recheck(base,info.id)
    assert(!version.deployAuthorized&&version.outputSHA256===info.outputSHA256)
    report.versions[phase]=version.outputSHA256
    const config=json(join(dir,'workers/default/worker.config.json'))
    const {manifest}=json(join(folder,'manifest.json'))
    const prefix='workers/default/bundle/', entry=prefix+config.manifest.mainModule
    const modules=[entry,...Object.keys(manifest).filter(x=>x.startsWith(prefix)&&x!==entry)].map(f=>({type:'ESModule',path:join(dir,f)}))
    versions[phase]={config,modules,modulesRoot:join(dir,prefix)}
  }
  async function execute(phase,tag,fn){
    step=tag
    const deny=()=>{report.outside++;return new Response(null,{status:403})}
    const {config,modules,modulesRoot}=versions[phase]
    const once=randomBytes(32).toString('hex')
    const bindings=phase==='bootstrap'?{CHIA_SETUP_SECRET:once,CHIA_SETUP_UNTIL:new Date(Date.now()+300000).toISOString()}:
      {INQUIRY_MODE:config.env.INQUIRY_MODE.value,INQUIRY_ORIGIN:config.env.INQUIRY_ORIGIN.value,INQUIRY_HASH_KEY:once}
    const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:4886,cf:false,telemetry:{enabled:false},resourcePersistencePath:join(state,'store'),
      workers:[
        {name:'gate',modules:true,serviceBindings:{SITE:'site'},outboundService:deny,
          script:"export default {fetch(r,e){const req=new Request(r);req.headers.set('Host',new URL(r.url).host);return e.SITE.fetch(req)}}"},
        {name:'site',modulesRoot,modules,compatibilityDate:config.compatibilityDate,compatibilityFlags:config.compatibilityFlags,bindings,
          d1Databases:{DB:'restore'},r2Buckets:{MEDIA:'restore'},kvNamespaces:{SESSION:'empty-'+tag},outboundService:deny}
      ]}))
    try{
      const db=await mf.getD1Database('DB','site'),bucket=await mf.getR2Bucket('MEDIA','site')
      const call=(path,options={})=>{assert(new URL(path,origin).origin===origin);return mf.dispatchFetch(origin+path,{redirect:'manual',...options})}
      await fn({db,bucket,call,once})
    }finally{await mf.dispose()}
  }
  await execute('bootstrap','blank',async({db,bucket,call,once})=>{
    assert.equal(await db.prepare(tableCount).first('n'),0)
    assert.equal((await bucket.list()).objects.length,0)
    step='initialize'
    const response=await call('/_emdash/api/setup',{method:'POST',headers:{origin,'Content-Type':'application/json','X-EmDash-Request':'1','X-Chia-Setup':once},
      body:JSON.stringify({title:'Offline content recovery',includeContent:false})})
    assert.equal(response.status,200)
    assert((await response.json()).data.seedComplete)
    assert.equal(await db.prepare(tableCount).first('n'),82)
  })
  await execute('private','restore',async({db,bucket})=>{
    const ddl=startupSQL.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean)
    assert.equal(ddl.length,7)
    await statements(db,ddl)
    const initial=report.initial=await readCounts(db)
    assert(initial.tables===85&&initial._emdash_fields===82&&initial._emdash_collections===7)
    assert(checkNames.slice(2).every(k=>initial[k]===0))
    step='restore-media'
    assert.equal((await bucket.list()).objects.length,0)
    const uploaded=await bucket.put(key,jpeg,{httpMetadata:{contentType:'image/jpeg'},onlyIf:{etagDoesNotMatch:'*'}})
    assert(uploaded)
    const media=db.prepare("INSERT INTO media(id,filename,mime_type,size,width,height,storage_key,content_hash) VALUES (?,?, 'image/jpeg',?,?,?,?,?)")
      .bind('01KEZZZZZZP6AF100000000001',key,jpeg.length,width,height,key,'sha1:'+sha(jpeg,'sha1'))
    step='insert'
    const inserted=await db.batch([db.prepare(guard),...commands.map(q=>db.prepare(q)),media])
    assert(inserted.every(r=>r.success))
    report.inserted={contentStatements:commands.length,mediaStatements:1,rowsWritten:inserted.reduce((n,r)=>n+r.meta.rows_written,0)}
    step='repeat'
    await assert.rejects(db.batch([db.prepare(guard)]),/malformed JSON/i)
    report.rejectedNonempty=true
    step='readback'
    assert.deepEqual(await roundtrip(db),content)
  })
  await execute('private','reopen',async({db,bucket,call})=>{
    const actual=await roundtrip(db)
    assert.deepEqual(actual,content)
    report.reopenedDigest=actual.sha256
    const counts=report.reopened=await readCounts(db)
    assert(counts.tables===85&&counts.media===1&&counts.users===0&&counts.credentials===0&&counts.chia_inquiry===0&&counts.chia_reference_write===0)
    for(const c of seed.collections)assert.equal(counts['ec_'+c.slug],actual.totals[c.slug])
    assert(counts.revisions===231&&counts._emdash_menus===2&&counts._emdash_menu_items===12)
    report.foreignKeys=(await db.prepare('PRAGMA foreign_key_check').all()).results.length
    assert.equal(report.foreignKeys,0)
    step='check-media'
    const obj=await bucket.get(key)
    assert(obj&&obj.size===jpeg.length&&obj.httpMetadata.contentType==='image/jpeg')
    assert.equal((await bucket.list()).objects.length,1)
    report.reopenedJPEG=sha(Buffer.from(await obj.arrayBuffer()))
    assert.equal(report.reopenedJPEG,sha(jpeg))
    assert.equal(await db.prepare("SELECT count(*) AS n FROM media WHERE storage_key=? AND status='ready' AND mime_type='image/jpeg' AND size=? AND width=? AND height=? AND content_hash=? AND author_id IS NULL")
      .bind(key,jpeg.length,width,height,'sha1:'+sha(jpeg,'sha1')).first('n'),1)
    for(const [type,path] of [['raw',image],['webp',variant(image,320,85)]])for(const [method,headers] of [['GET',{}],['HEAD',{}],['GET',{Range:'bytes=0-3'}],['GET',{'If-None-Match':'*'}]]){
      step='deny-'+type
      const res=await call(path,{method,headers})
      assert.equal(res.status,404)
      assert.equal((await res.arrayBuffer()).byteLength,0)
      report.privateChecks.push({type,method,condition:Object.keys(headers)[0]??null,status:res.status})
    }
    const get=async path=>{
      const res=await call(path)
      assert.equal(res.status,200)
      assert.match(res.headers.get('x-robots-tag')??'',/noindex/)
      const html=await res.text()
      assert(!html.includes(key))
      return html
    }
    report.public=[]
    for(const prefix of ['','/en']){
      step='public-index'
      const list=JSON.parse(await get(prefix+'/index.json'))
      assert.equal(list.length,175)
      for(const [i,item] of list.entries()){
        const suffix=String(i+1).padStart(3,'0')
        assert(item.code==='TRIAL-'+suffix&&item.title===(prefix?'Trial sample ':'演練樣品 ')+suffix&&item.url===prefix+'/drug/trial-product-'+suffix+'/')
      }
      step='public-detail'
      for(const index of [0,87,174])assert((await get(list[index].url)).includes(list[index].code))
      report.public.push({language:prefix?'en':'zh',index:list.length,digest:sha(JSON.stringify(list)),details:3})
    }
    step='sitemap'
    const links=[...(await get('/sitemap.xml')).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>new URL(m[1]).pathname)
    assert(links.length===466&&new Set(links).size===466&&!links.some(s=>s.includes('trial-edit')))
    report.sitemap=links.length
    assert.deepEqual(await readCounts(db),counts)
    assert.deepEqual(await roundtrip(db),content)
  })
  assert.equal(report.outside,0)
  assert.equal(sha(read(import.meta.filename)),report.runner)
  assert.equal(sha(read(join(root,'scripts/p6a-dr-model.mjs'))),report.model)
  report.finished=new Date()
  report.complete=true
  writeFileSync(join(root,'evidence/6a/g',basename(state)+'.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
}
try{
  const mode=process.argv[2]
  assert(process.argv.length===3&&['fixture','staged'].includes(mode))
  if(process.env.P6A_DR_LOCAL){
    assert(/^p6a-dr-local-[A-Za-z0-9]{6}$/.test(process.env.P6A_DR_LOCAL))
    const state=safe(join(local,process.env.P6A_DR_LOCAL))
    assert(process.cwd()===state)
    await run(state,mode)
  }else{
    const state=mkdtempSync(join(safe(local),'p6a-dr-local-'))
    const env={HOME:state,USERPROFILE:state,TEMP:state,TMP:state,TMPDIR:state,P6A_DR_LOCAL:basename(state)}
    for(const k of ['PATH','SystemRoot','ComSpec'])env[k]=process.env[k]
    const r=spawnSync(process.execPath,[import.meta.filename,mode],{env,cwd:state,encoding:'utf8',windowsHide:true,timeout:140000})
    if(r.status===0)console.log('Verified',mode,basename(state))
    else{
      console.error('Local restore stopped',r.status,r.error?.code,r.stdout?.match(/Failed [a-zA-Z0-9_ -]{1,110}/)?.[0]??'runtime')
      process.exitCode=1
    }
  }
}catch(e){
  const trace=e.stack?.match(/p6a-dr-local\.mjs:\d+/g)?.map(s=>s.replace('.mjs:','-')).slice(0,3)
  console.log('Failed',step,e.name,e.code??'',...(trace??[]),typeof e.actual==='number'?e.actual:'')
  process.exitCode=1
}
