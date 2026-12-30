// Local only. No network client, upload, site switch or in-place restore.
import fs from 'node:fs'
import {basename,dirname,resolve} from 'node:path'
import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {root} from './runtime.mjs'
import {emptyFour} from './four-lab.mjs'
import {databaseFile} from './d1-install.mjs'
import {authorMap,authorUpdates,dump,hash,replay,sha} from './p5-backup-data.mjs'

const local=resolve(root,'.local')
const vault=resolve(local,'backup5')
const folderId=/^full-[a-f0-9]{8}-[a-f0-9]{3}$/
const fileId=/^[a-f0-9]{64}\.sqlite$/
const format='chia-lin-p5-v1'
const mediaBinding='chia-lin-local-site-media-1229'
const bundlePattern=/^(recovery|transfer)-(studio|cloud-[a-f0-9]{12}|full-[a-f0-9]{8}-[a-f0-9]{3})-\d{13}-[a-f0-9]{12}\.cl5$/
assert.equal(basename(root),'chia-lin-5-astro')
const safe=path=>{assert.equal(fs.realpathSync.native(path),path);return path}
const regular=path=>{
  const st=fs.statSync(safe(path))
  assert(st.isFile()&&st.nlink===1&&st.size<=128*1024**2)
  return path
}
const read=path=>fs.readFileSync(regular(path))
const write=(path,value)=>fs.writeFileSync(path,value,{flag:'wx',mode:0o600,flush:true})
const mkdir=path=>{fs.mkdirSync(path,{mode:0o700});return safe(path)}
const state=p=>resolve(p.dir,'.local/db',p.id,'v3')
const sql=statements=>statements.join(';\n')+';\n'
const dbRead=(path,fn)=>{
  for(const suffix of ['-shm','-wal','-journal'])if(fs.existsSync(path+suffix))regular(path+suffix)
  const db=new DatabaseSync(regular(path),{readOnly:true})
  try{db.exec('BEGIN');return fn(db)}finally{db.close()}
}
export function release(name='studio'){
  assert(name==='studio'||folderId.test(name))
  const base=name==='studio'?root:safe(resolve(local,name))
  // The lab has its own port and Vite shim. Bind to the exact root build
  // configuration, but reject different lab sources and static resources.
  const files=['package-lock.json','astro.config.mjs','cloudflare.config.ts','tsconfig.json']
  for(const dir of ['src','cms','public'])for(const f of fs.readdirSync(resolve(base,dir),{recursive:true,withFileTypes:true})){
    assert(f.isFile()||f.isDirectory())
    if(f.isFile())files.push(resolve(f.parentPath,f.name).slice(base.length+1))
  }
  const digest=hash(files.sort().map(file=>[file.replaceAll('\\','/'),
    sha(read(resolve(['package-lock.json','astro.config.mjs'].includes(file)?root:base,file)))]))
  if(base!==root)assert.equal(digest,release(),'Code changed')
  return digest
}
function source(name){
  safe(local)
  if(name!=='studio'){
    assert.match(name,folderId)
    const project={id:name,dir:safe(resolve(local,name))}
    return {path:databaseFile(project),dir:state(project)}
  }
  // Do not contact the editor. If a process may still own this site, abort.
  const active=resolve(local,'active.json')
  if(fs.existsSync(active)){
    const {pid,wrapper}=JSON.parse(read(active))
    for(const id of [pid,wrapper]){
      assert(Number.isSafeInteger(id)&&id>0)
      try{process.kill(id,0)}catch(e){if(e.code==='ESRCH')continue;throw e}
      throw Error('Editor active')
    }
  }
  const {id,key}=JSON.parse(read(resolve(local,'studio.json')))
  assert.match(id,folderId)
  assert.match(basename(key),fileId)
  const dir=safe(state({dir:root,id}))
  const path=regular(resolve(dir,'d1/miniflare-D1DatabaseObject',basename(key)))
  assert.equal(path,resolve(local,'db',id,key))
  return {dir,path}
}

// Read-only adapter for the pinned local simulator. Its metadata database,
// blob names and KV never enter the package. No source-side Miniflare write.
function snapshot(name){
  const {path,dir}=source(name)
  const data=dbRead(path,db=>dump(db))
  const index=safe(resolve(dir,'r2/miniflare-R2BucketObject'))
  const entries=fs.readdirSync(index).filter(f=>fileId.test(f))
  assert(entries.length===1||entries.length===0&&data.media.length===0)
  const objects=entries.length===0?[]:dbRead(resolve(index,entries[0]),db=>{
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    assert(!db.prepare('SELECT 1 FROM _mf_multipart_uploads LIMIT 1').get())
    return db.prepare('SELECT * FROM _mf_objects ORDER BY key').all().map(row=>{
      assert.match(row.blob_id,/^[a-f0-9]{80}$/)
      const bytes=read(resolve(dir,'r2',mediaBinding,'blobs',row.blob_id))
      return {key:row.key,size:row.size,httpMetadata:JSON.parse(row.http_metadata),
        customMetadata:JSON.parse(row.custom_metadata),sha256:sha(bytes),body:bytes.toString('base64')}
    })
  })
  const media=checkMedia(objects,data.media)
  return {dbName:basename(path),statements:data.statements,objects,summary:{...data.summary,...media}}
}
function checkMedia(objects,rows){
  assert.equal(objects.length,rows.length)
  const manifest=objects.map(({body,...o},i)=>{
    const row=rows[i],bytes=Buffer.from(body,'base64')
    assert(row.status==='ready'&&row.storage_key===o.key&&o.size===row.size&&bytes.length===row.size)
    assert.equal(row.mime_type,o.httpMetadata.contentType)
    assert(!o.httpMetadata.cacheExpiry&&Object.keys(o.customMetadata).length===0,'Review metadata')
    assert.equal(row.content_hash,'sha1:'+sha(bytes,'sha1'))
    assert.equal(o.sha256,sha(bytes))
    return o
  })
  return {objects:manifest.length,bytes:manifest.reduce((a,b)=>a+b.size,0),manifestSHA256:hash(manifest)}
}
function validate(data){
  const {dbName,mode,statements,objects,summary}=data
  assert.match(dbName,fileId)
  const checked=replay(statements,db=>dump(db,mode))
  assert.equal(sha(sql(statements)),checked.summary.sqlSHA256)
  assert.deepEqual({...checked.summary,...checkMedia(objects,checked.media)},summary)
  return data
}
function keyFor(mode){
  const key=process.env[mode==='recovery'?'P5_BACKUP_KEY':'P5_TRANSFER_KEY']
  assert(typeof key==='string'&&/^[a-f0-9]{64}$/.test(key),'Key required')
  return Buffer.from(key,'hex')
}
function seal(name,data){
  const iv=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',keyFor(data.mode),iv)
  cipher.setAAD(Buffer.from(format+'/'+name))
  const bytes=cipher.update(JSON.stringify(data))
  return Buffer.concat([iv,bytes,cipher.final(),cipher.getAuthTag()])
}
export function openBundle(name,bytes){
  const m=bundlePattern.exec(name)
  assert(m,'Invalid bundle')
  safe(vault)
  bytes??=read(resolve(vault,name))
  const decr=createDecipheriv('aes-256-gcm',keyFor(m[1]),bytes.subarray(0,12),{authTagLength:16})
  decr.setAAD(Buffer.from(format+'/'+name))
  decr.setAuthTag(bytes.subarray(-16))
  const data=JSON.parse(Buffer.concat([decr.update(bytes.subarray(12,-16)),decr.final()]))
  assert(data.format===format&&data.name===name&&data.mode===m[1]&&data.source===m[2])
  return validate(data)
}
function save(mode,src,snap,version){
  const name=[mode,src,Date.now(),randomBytes(6).toString('hex')].join('-')+'.cl5'
  const data={format,name,mode,source:src,release:version,...snap}
  const dest=resolve(safe(vault),name)
  const encrypted=seal(name,data)
  assert(encrypted.length<128*1024**2)
  const temp=dest+'.partial'
  write(temp,encrypted)
  openBundle(name,read(temp))
  // Publish only a completely written, authenticated and replayed snapshot.
  fs.linkSync(temp,dest)
  fs.unlinkSync(temp)
  return {name,mode,release:version,encryptedBytes:encrypted.length,sha256:sha(encrypted),summary:data.summary}
}
// Adapter for a validated offline acquisition. A synthetic 64-hex dbName
// is local simulator metadata only. Do not pass any remote credential or URL.
export function packSnapshot(src,dbName,statements,objects,version=release(),keep=7){
  assert(folderId.test(src)||/^cloud-[a-f0-9]{12}$/.test(src))
  assert.match(dbName,fileId)
  assert.equal(version,release(),'Code changed')
  const checked=replay(statements,db=>dump(db))
  const summary={...checked.summary,...checkMedia(objects,checked.media)}
  const persist=()=>save('recovery',src,{dbName,statements:checked.statements,objects,summary},version)
  if(src.startsWith('cloud-'))return rotate(src,false,keep,persist)
  safe(local)
  if(!fs.existsSync(vault))mkdir(vault)
  return {...persist(),expired:0}
}
export function backup(name,daily=false,keep=7){
  if(name!=='studio')assert.match(name,folderId)
  return rotate(name,daily,keep,()=>{
    const version=release(name),snap=snapshot(name)
    assert.deepEqual(snapshot(name).summary,snap.summary,'Source changed')
    assert.equal(version,release(name),'Code changed')
    return save('recovery',name,snap,version)
  })
}
function rotate(name,daily,keep,persist){
  assert(Number.isInteger(keep)&&keep>=2&&keep<=90)
  keyFor('recovery')
  safe(local)
  if(!fs.existsSync(vault))mkdir(vault)
  safe(vault)
  const lock=resolve(vault,name+'.lock')
  write(lock,String(process.pid))
  try{
    const list=fs.readdirSync(vault).filter(n=>bundlePattern.test(n)&&n.startsWith('recovery-'+name+'-')).sort().reverse()
    const time=file=>Number(file.split('-').at(-2))
    if(list.length)assert(time(list[0])<Date.now(),'Check clock')
    if(daily&&list.length&&Math.floor(time(list[0])/86400000)===Math.floor(Date.now()/86400000)){
      dbRead(source(name).path,db=>assert(!db.prepare('SELECT 1 FROM chia_reference_write').get(),'Lock'))
      openBundle(list[0])
      return {alreadyVerifiedToday:list[0]}
    }
    const result=persist()
    const expired=list.slice(keep-1)
    // Fail closed on unreadable/unknown-key history. Preserve every file.
    if(expired.length){
      for(const file of list)openBundle(file)
      for(const file of expired)fs.unlinkSync(regular(resolve(vault,file)))
    }
    return {...result,expired:expired.length}
  }finally{fs.unlinkSync(regular(lock))}
}
export function transfer(name){
  const src=openBundle(name)
  assert(src.mode==='recovery'&&!keyFor('transfer').equals(keyFor('recovery')))
  const {statements}=replay(src.statements,db=>{
    const map=authorMap(db)
    const exported=dump(db,'transfer',map)
    const body=sql(exported.statements)
    for(const id of Object.keys(map))assert(!body.includes(id),'Embedded user ID requires review')
    return exported
  })
  const checked=replay(statements,db=>dump(db,'transfer'))
  assert(checked.summary.accounts===0&&checked.summary.passkeys===0)
  const {dbName,objects}=src
  return save('transfer',src.source,{dbName,statements,objects,summary:{...checked.summary,...checkMedia(objects,checked.media)}},src.release)
}

// Explicit private staging only. A media key is never used as a local path.
// Validate every byte against the authenticated package before hand-off.
export function stage(name,existing){
  const data=openBundle(name)
  assert.equal(data.mode,'transfer')
  const dir=resolve(vault,name+'.private')
  if(existing)safe(dir)
  else mkdir(dir)
  const expected=[]
  const emit=(file,bytes)=>{
    const target=resolve(dir,file)
    expected.push(file)
    if(!existing)write(target,bytes)
    assert.equal(sha(read(target)),sha(bytes))
  }
  emit('d1.sql',sql(data.statements))
  const manifest=data.objects.map(({body,...o},i)=>{
    const file=String(i).padStart(6,'0')+'.bin'
    emit(file,Buffer.from(body,'base64'))
    return {...o,file}
  })
  emit('r2.json',JSON.stringify(manifest,null,2))
  emit('lengths.json',JSON.stringify(data.statements.map(s=>Buffer.byteLength(s+';\n'))))
  assert.deepEqual(fs.readdirSync(dir).sort(),expected.sort())
  return {verified:name+'.private',files:expected.length,upload:false}
}

async function simulator(project,fn){
  // The emulator child process never needs access to either archive key.
  const keys={}
  for(const key of ['P5_BACKUP_KEY','P5_TRANSFER_KEY'])if(process.env[key]!==undefined){
    keys[key]=process.env[key]
    delete process.env[key]
  }
  try{return await runLocal(project,fn)}finally{Object.assign(process.env,keys)}
}
async function runLocal(project,fn){
  const {Miniflare,convertV4MiniflareOptions}=await import('miniflare')
  const opt=convertV4MiniflareOptions({host:'127.0.0.1',port:4740,cf:false,telemetry:{enabled:false},modules:true,
    script:'export default {fetch(){return new Response(null,{status:403})}}',
    resourcePersistencePath:state(project),r2Buckets:{MEDIA:mediaBinding},d1Databases:{DB:'p5-blank'}})
  const mf=new Miniflare(opt)
  try{return await fn(await mf.getD1Database('DB'),await mf.getR2Bucket('MEDIA'))}
  finally{await mf.dispose()}
}
async function list(bucket){
  const keys=[]
  let cursor
  do{
    const page=await bucket.list({cursor,limit:75})
    keys.push(...page.objects.map(o=>o.key))
    cursor=page.truncated?page.cursor:undefined
  }while(cursor)
  return keys.sort()
}
export async function restore(name){
  const data=openBundle(name)
  assert.equal(data.release,release(),'Code changed')
  const target=emptyFour(4742)
  assert(!fs.existsSync(state(target)))
  await simulator(target,async(db,bucket)=>{
    assert.equal((await list(bucket)).length,0)
    assert.equal((await db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'").first()).n,0)
    for(let i=0;i<data.statements.length;i+=40){
      const result=await db.batch(data.statements.slice(i,i+40).map(s=>db.prepare(s)))
      assert(result.every(x=>x.success))
    }
    for(const {key,body,httpMetadata,customMetadata} of data.objects){
      await bucket.put(key,Buffer.from(body,'base64'),{httpMetadata,customMetadata})
    }
  })
  await simulator(target,async(db,bucket)=>{
    assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0)
    assert.deepEqual(await list(bucket),data.objects.map(o=>o.key).sort())
    for(const o of data.objects){
      const current=await bucket.get(o.key)
      assert.equal(sha(Buffer.from(await current.arrayBuffer())),o.sha256)
      for(const k of ['httpMetadata','customMetadata'])assert.deepEqual(current[k],o[k])
    }
  })
  const path=databaseFile(target)
  const db=new DatabaseSync(path)
  try{assert.equal(db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy,0)}finally{db.close()}
  const result=dbRead(path,db=>dump(db,data.mode))
  assert.deepEqual({...result.summary,...checkMedia(data.objects,result.media)},data.summary)
  // Astro's local integration expects its own simulator file name.
  const dest=resolve(dirname(path),data.dbName)
  assert(!fs.existsSync(dest)&&!fs.existsSync(resolve(state(target),'kv')))
  fs.renameSync(path,dest)
  assert.equal(databaseFile(target),dest)
  assert.equal(release(target.id),data.release,'Code changed')
  return {target,batches:Math.ceil(data.statements.length/40),summary:data.summary,sessionCopied:false,switched:false}
}

if(import.meta.main){
  const [command,name,flag,...rest]=process.argv.slice(2)
  try{
    assert(!rest.length)
    let result
    if(['backup','daily'].includes(command)&&flag==='--stopped')result=backup(name,command==='daily')
    else if(command==='transfer'&&!flag)result=transfer(name)
    else if(command==='verify'&&!flag)result=openBundle(name).summary
    else if(command==='restore'&&!flag){
      const {target,...info}=await restore(name)
      result={isolated:target.id,...info}
    }else if(command==='stage'&&flag==='--private')result=stage(name,false)
    else if(command==='check-stage'&&!flag)result=stage(name,true)
    else if(command==='authors'&&flag==='--private'){
      const data=openBundle(name)
      assert.equal(data.mode,'recovery')
      const map=replay(data.statements,authorMap)
      write(resolve(vault,name+'.authors.json'),JSON.stringify(map,null,2))
      result={privateMap:true,accounts:Object.keys(map).length}
    }else if(command==='plan-authors'&&flag==='--stopped'){
      assert.match(name,folderId)
      const map=JSON.parse(read(resolve(safe(vault),name+'.approved.json')))
      const queries=dbRead(source(name).path,db=>authorUpdates(db,map))
      write(resolve(vault,name+'.plan.sql'),sql(queries))
      result={planned:queries.length,executed:false}
    }else throw Error('Arguments')
    console.log(JSON.stringify(result,null,2))
  }catch(e){
    const msg=[
      [/Key required/,'缺少 32 bytes 隨機金鑰。'],
      [/authenticat/,'封存無法驗證。請核對金鑰、原檔名和完整性。'],
      [/Lock|Editor active/,'來源正在使用、仍持鎖或有待查狀態。'],
      [/Schema drift|Code changed/,'程式或結構不符。請先找回對應版本。'],
      [/EEXIST/,'檔案或工作鎖已存在。請勿覆蓋。']
    ].find(([p])=>p.test(e.message))?.[1]
    console.error(msg??'未完成。核對參數、來源、版本、授權及完整性。','請保留來源並隔離未完成的副本。',e.code??e.name)
    process.exitCode=1
  }
}
