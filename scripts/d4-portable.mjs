// Offline laboratory only. No credentials, remote adapters, input paths, or upload modes.
import {root,lab,astro,digest} from './runtime.mjs'
import {makeFour} from './four-lab.mjs'
import {databaseFile} from './d1-install.mjs'
import {installD4} from './d4-model.mjs'
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {basename,resolve,dirname} from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const sha=(x,algo='sha256')=>createHash(algo).update(x).digest('hex')
const hash=x=>sha(JSON.stringify(x))
const write=(path,data)=>fs.writeFileSync(path,data,{flag:'wx'})
const read=fs.readFileSync
const json=path=>JSON.parse(read(path))
const state=p=>resolve(p.dir,'.local/db',p.id,'v3')
assert.equal(basename(root),'chia-lin-5-astro')
assert.equal(fs.realpathSync(resolve(root,'.local')),resolve(root,'.local'))
const tag=process.argv[2]||'restore'
assert.match(tag,/^[a-z0-9-]{1,25}$/)
const output=resolve(root,'evidence/4d/portable-'+tag+'.json')
assert(!fs.existsSync(output),'Supply another evidence tag')
const report={startedUTC:new Date(),localOnly:true}
let step='init'
const source=makeFour('portable',4688),target=lab('full')
report.source=source.id
report.target=target.id
assert(!fs.existsSync(state(target)))
const priv=resolve(source.dir,'portable')
fs.mkdirSync(priv)
assert.equal(fs.realpathSync(priv),priv)
const sqlFile=resolve(priv,'d1.sql'),objectFile=resolve(priv,'objects.json')
const bin=i=>resolve(priv,String(i).padStart(5,'0')+'.bin')
const ident=name=>{assert.match(name,/^[a-zA-Z_][a-zA-Z0-9_]*$/);return '"'+name+'"'}
function dump(project){
  const db=new DatabaseSync(databaseFile(project),{readOnly:true})
  try{
    const all=q=>db.prepare(q).all()
    assert.equal(all('pragma integrity_check')[0].integrity_check,'ok')
    assert.equal(all('pragma foreign_key_check').length,0)
    const schema=all("SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*' ORDER BY name")
    const ofType=t=>schema.filter(x=>x.type===t)
    const tables=ofType('table')
    assert(schema.every(x=>['table','index','trigger'].includes(x.type)))
    assert(schema.some(x=>x.name==='cl_d1_product_code'&&x.sql.startsWith('CREATE UNIQUE INDEX')))
    const statements=[...tables,...ofType('index')].map(s=>s.sql)
    let rows=0,maxColumns=0
    const ordered=new Set()
    for(const {name} of tables){
      // All table definitions and unique indexes exist before the first row.
      // Place populated parents first. Never turn foreign key checks off.
      if(!all('SELECT 1 FROM '+ident(name)+' LIMIT 1').length)ordered.add(name)
    }
    while(ordered.size<tables.length){
      const n=ordered.size
      for(const {name} of tables)if(!ordered.has(name)&&all('pragma foreign_key_list('+ident(name)+')').every(k=>ordered.has(k.table)))ordered.add(name)
      assert(ordered.size>n,'Populated cyclic FK needs a separate migration plan')
    }
    for(const name of ordered){
      const t=ident(name),columns=all('PRAGMA table_info('+t+')').map(x=>ident(x.name))
      maxColumns=Math.max(maxColumns,columns.length)
      const raw=all('SELECT rowid as "__rid", * FROM '+t+' ORDER BY rowid')
      for(const row of raw)for(const value of Object.values(row)){
        if(typeof value==='string')assert(!value.includes('\0'),'SQLite quote would truncate NUL')
      }
      // Preserve rowid and distinguish SQL NULL, strings, integers, REAL and BLOB.
      const quoted=all('SELECT rowid as "__rid",'+columns.map(c=>'quote('+c+') as '+c).join(',')+' FROM '+t+' ORDER BY rowid')
      for(const row of quoted)statements.push('INSERT INTO '+t+'(rowid,'+columns.join(',')+') VALUES('+Object.values(row).join(',')+')')
      rows+=quoted.length
    }
    statements.push(...ofType('trigger').map(s=>s.sql))
    const lengths=statements.map(s=>Buffer.byteLength(s+';\n'))
    assert(maxColumns<=100&&Math.max(...lengths)<=100000)
    const sql=Buffer.from(statements.join(';\n')+';\n')
    const media=all('SELECT storage_key,size,content_hash,mime_type,status FROM media ORDER BY storage_key')
    const pending=all('SELECT draft_revision_id,live_revision_id FROM ec_news WHERE draft_revision_id IS NOT NULL')
    assert(pending.length===1&&pending[0].live_revision_id&&pending[0].live_revision_id!==pending[0].draft_revision_id)
    const summary={tables:tables.length,indexes:ofType('index').length,triggers:ofType('trigger').length,rows,maxColumns,
      statements:lengths.length,maxStatementBytes:Math.max(...lengths),sqlBytes:sql.length,sqlSHA256:sha(sql),
      menus:all('select count(*) n from _emdash_menus')[0].n,menuItems:all('select count(*) n from _emdash_menu_items')[0].n,
      integrity:'ok',foreignKeyViolations:0,productCodeIndex:true}
    return {summary,sql,lengths,media}
  }finally{db.close()}
}
async function withLocal(p,fn){
  const opt=convertV4MiniflareOptions({host:'127.0.0.1',port:4688,cf:false,telemetry:{enabled:false},modules:true,
    script:'export default {fetch(){return new Response(null,{status:403})}}',
    resourcePersistencePath:state(p),r2Buckets:{MEDIA:'chia-lin-local-site-media-1229'},
    ...(p===target?{d1Databases:{DB:'d4-portable-blank'}}:{})})
  const mf=new Miniflare(opt)
  try{return await fn(await mf.getR2Bucket('MEDIA'),mf)}
  finally{await mf.dispose()}
}
async function listing(bucket){
  const objects=[]
  let cursor
  do{
    const page=await bucket.list({cursor,limit:75})
    objects.push(...page.objects.map(o=>o.key))
    cursor=page.truncated?page.cursor:undefined
  }while(cursor)
  return objects.sort()
}
async function objects(bucket,media,backup){
  const keys=await listing(bucket)
  const mapping=new Map(media.map(m=>[m.storage_key,m]))
  assert.equal(keys.length,media.length)
  assert.equal(mapping.size,media.length)
  assert.equal(hash(keys),hash([...mapping.keys()].sort()))
  const entries=[]
  for(const [i,key] of keys.entries()){
    const o=await bucket.get(key),row=mapping.get(key)
    const data=Buffer.from(await o.arrayBuffer())
    assert(row.status==='ready'&&o.size===row.size&&data.length===row.size&&o.httpMetadata.contentType===row.mime_type)
    assert(row.content_hash==='sha1:'+sha(data,'sha1'))
    if(backup)write(bin(i),data)
    entries.push({key,size:data.length,sha256:sha(data),httpMetadata:o.httpMetadata,customMetadata:o.customMetadata})
  }
  return entries
}
function check(sql,manifest){
  assert(sha(sql)===report.database.sqlSHA256&&hash(manifest)===report.media.manifestSHA256)
  for(const [i,o] of manifest.entries())assert(sha(read(bin(i)))===o.sha256)
}
async function run(){
  step='exporting'
  const original=dump(source)
  report.database=original.summary
  write(sqlFile,original.sql)
  write(resolve(priv,'lengths.json'),JSON.stringify(original.lengths))
  const inventory=await withLocal(source,b=>objects(b,original.media,true))
  write(objectFile,JSON.stringify(inventory))
  report.media={objects:inventory.length,bytes:inventory.reduce((s,r)=>s+r.size,0),
    maxBytes:Math.max(...inventory.map(o=>o.size)),manifestSHA256:hash(inventory)}
  const sql=read(sqlFile),lengths=json(resolve(priv,'lengths.json')),manifest=json(objectFile)
  assert.equal(hash(lengths),hash(original.lengths))
  check(sql,manifest)
  assert.throws(()=>check(sql.subarray(1),manifest))
  assert.throws(()=>check(sql,manifest.slice(1)))
  report.corruptSqlAndIncompleteManifestRejected=true
  step='restore'
  await withLocal(target,async(bucket,mf)=>{
    assert.equal((await listing(bucket)).length,0)
    const db=await mf.getD1Database('DB')
    assert.equal((await db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'").first()).n,0)
    let offset=0
    const commands=lengths.map(len=>{
      const stmt=sql.subarray(offset,offset+len).toString()
      offset+=len
      assert(stmt.endsWith(';\n'))
      return db.prepare(stmt)
    })
    assert.equal(offset,sql.length)
    for(let i=0;i<commands.length;i+=40){
      step='blank D1 batch '+i
      const result=await db.batch(commands.slice(i,i+40))
      assert(result.every(r=>r.success))
    }
    assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0)
    step='R2 put'
    for(const [i,o] of manifest.entries()){
      const data=read(bin(i))
      assert.equal(sha(data),o.sha256)
      await bucket.put(o.key,data,{httpMetadata:o.httpMetadata,customMetadata:o.customMetadata})
    }
  })
  step='reopen'
  await withLocal(target,async(bucket,mf)=>{
    const db=await mf.getD1Database('DB')
    assert.equal((await db.prepare('SELECT COUNT(*) n FROM ec_products').first()).n,176)
    assert.equal(hash(await objects(bucket,original.media,false)),report.media.manifestSHA256)
  })
  // Miniflare's temporary database ID and the Astro integration's local ID differ.
  // Match the integration's file name only after closing the brand new database.
  const dbPath=databaseFile(target)
  const db=new DatabaseSync(dbPath)
  try{assert.equal(db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy,0)}finally{db.close()}
  assert(!fs.existsSync(dbPath+'-wal')||fs.statSync(dbPath+'-wal').size===0)
  const local=resolve(dirname(dbPath),basename(databaseFile(source)))
  assert(!fs.existsSync(local))
  fs.renameSync(dbPath,local)
  const restored=dump(target)
  assert.equal(hash(restored.summary),hash(original.summary))
  const verify=installD4(target)
  assert(!verify.converted&&hash(verify.after)===hash(source.conversion.after))
  const {collections,fields,ordered,revisions,pending,totals}=verify.after
  report.rebuilt={blankD1AndR2:true,d1Batches:Math.ceil(lengths.length/40),schemaAndRowsIdentical:true,r2ReopenedAndReadAll:true,
    metadataCompared:['httpMetadata','customMetadata'],collections,fields,ordered,revisions,pending:pending.length,totals}
  step='preview'
  const config=resolve(target.dir,'astro.config.mjs')
  fs.writeFileSync(config,read(config,'utf8').replaceAll('4799','4689'))
  report.build=await astro(target,'build')
  const server=await astro(target,'preview',4689)
  try{
    const url='http://localhost:4689'
    async function fetchLocal(path){
      const u=new URL(path,url)
      assert(u.origin===url)
      const r=await fetch(u,{redirect:'manual'})
      assert.equal(r.status,200)
      return r
    }
    const zh=await (await fetchLocal('/index.json')).json(),en=await (await fetchLocal('/en/index.json')).json()
    const paths=(await (await fetchLocal('/sitemap.xml')).text()).split('<loc>').length-1
    assert(zh.length===176&&en.length===175&&paths===466)
    assert(zh.some(r=>r.code==='123456')&&!en.some(r=>r.code==='123456'))
    const cards=await (await fetchLocal('/api/catalogue.json?lang=zh')).json()
    const photo=cards.find(r=>r.code==='70').photo
    const img=Buffer.from(await (await fetchLocal(photo)).arrayBuffer())
    assert(manifest.some(o=>o.sha256===sha(img)))
    assert.equal(digest(target.dir),report.build)
    report.preview={zh:zh.length,en:en.length,paths,zhOnlyPreserved:true,originalMediaSHA256Matched:true}
  }finally{await server.close()}
  report.endedUTC=new Date()
  write(output,JSON.stringify(report,null,2)+'\n')
  console.log(report)
}
// Never emit an engine's query, account or object values on failure.
run().catch(e=>{
  console.error('Stopped at',step,e.name,e.code,e.stack?.split('\n').find(l=>l.includes('at ')&&l.includes('d4-portable.mjs'))?.match(/:\d+:\d+/)?.[0],
    ['FOREIGN KEY','syntax error','too many','constraint failed','no such table','no such column','not authorized','no such function','SQLITE_BUSY','LIMIT','Timeout'].find(x=>e.message.includes(x)))
  process.exitCode=1
})
