// Stopped LOCAL lab copies only. This never accepts a path, database, URL,
// operator token or destination. No switch, retry, publishing or in-place fix.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {resolve,dirname,basename,relative} from 'node:path'
import {createHash} from 'node:crypto'
import {DatabaseSync,backup} from 'node:sqlite'
import {root} from './runtime.mjs'
import {databaseFile} from './d1-install.mjs'
import {inspectCurrent} from './d4-model.mjs'
import {emptyFour} from './four-lab.mjs'

const sha=x=>createHash('sha256').update(x).digest('hex')
const hash=x=>sha(JSON.stringify(x))
const state=({dir,id})=>resolve(dir,'.local/db',id,'v3')
const media=p=>resolve(state(p),'r2')
const slot='chia_reference_write'
const safe=path=>assert.equal(fs.realpathSync.native(path),path)
const local=resolve(root,'.local')
assert.equal(basename(root),'chia-lin-5-astro')
safe(local)

function lab(id){
  assert.match(id,/^full-[0-9a-f]{8}-[0-9a-f]{3}$/)
  const dir=resolve(local,id)
  safe(dir)
  return {id,dir}
}
function files(folder){
  safe(folder)
  const list=[]
  for(const f of fs.readdirSync(folder,{withFileTypes:true,recursive:true})){
    assert(f.isFile()||f.isDirectory(),'Unexpected link')
    if(f.isDirectory())continue
    const name=resolve(f.parentPath,f.name)
    safe(name)
    assert.equal(fs.statSync(name).nlink,1)
    list.push([relative(folder,name),sha(fs.readFileSync(name))])
  }
  assert(list.length)
  return hash(list.sort(([a],[b])=>a.localeCompare(b)))
}

function audit(db){
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0)
  const schema=db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*' ORDER BY name").all()
  assert(schema.some(r=>r.name==='cl_d1_product_code'&&r.sql==="CREATE UNIQUE INDEX cl_d1_product_code ON ec_products(lower(trim(code))) WHERE status='published' AND deleted_at IS NULL"))
  assert(!schema.some(r=>r.type==='trigger'&&/chia_reference_write/i.test(r.sql)),'Unexpected lock trigger')
  const tables={}
  for(const {type,name} of schema)if(type==='table'&&name!==slot){
    assert.match(name,/^[A-Za-z_]\w*$/)
    tables[name]=hash(db.prepare('SELECT rowid AS __rid,* FROM "'+name+'" ORDER BY rowid').all())
  }
  const locks=db.prepare('SELECT id,token,acquired_at FROM chia_reference_write').all()
  assert(locks.length<=1&&(!locks.length||locks[0].id===1))
  const {summary,owners,revisions}=inspectCurrent(db)
  const byId=new Map(revisions.map(r=>[r.id,r]))
  let live=0
  for(const [collection,rows] of Object.entries(owners)){
    const fields=db.prepare('SELECT f.slug FROM _emdash_fields f JOIN _emdash_collections c ON c.id=f.collection_id WHERE c.slug=?').all(collection)
    for(const row of rows){
      for(const pointer of [row.live_revision_id,row.draft_revision_id])if(pointer){
        const r=byId.get(pointer)
        assert(r?.entry_id===row.id&&r.collection===collection,'Unresolved revision')
      }
      if(row.status!=='published')continue
      const revision=byId.get(row.live_revision_id)
      assert(revision,'Published row missing live revision')
      const body=typeof revision.data==='string'?JSON.parse(revision.data):revision.data
      for(const {slug} of fields){
        const expected=body[slug]??null
        const actual=Array.isArray(row[slug])?JSON.stringify(row[slug]):row[slug]
        assert(Object.hasOwn(row,slug)&&(actual===expected||actual===JSON.stringify(expected)),
          'Live field disagrees with approved revision')
      }
      if(Object.hasOwn(body,'_slug'))assert(row.slug===body._slug,'Published URL mismatch')
      live++
    }
  }
  const items=db.prepare('SELECT storage_key,size,content_hash,mime_type,status FROM media ORDER BY storage_key').all()
  const lock=locks[0]
  const parts=lock?.token.match(/^[0-9a-f-]{36}:(products|product_categories|homepages|news|news_categories):(publish|PUT|PATCH|POST|DELETE):([0-9A-HJKMNP-TV-Z]{26})?$/i)
  const [,collection,operation,entry]=parts??[]
  const row=owners[collection]?.find(r=>r.id===entry)
  const pointers=row?{entry,live:row.live_revision_id,draft:row.draft_revision_id}:null
  const info={tables:Object.keys(tables).length+1,live,revisions:summary.revisions,pending:summary.pending.length,ordered:summary.ordered,
    objects:items.length,held:locks.length,acquiredUTC:lock?.acquired_at??null,collection,operation,pointers}
  return {info,lock,items,row,byId,data:hash([schema,tables])}
}

function inspect(id){
  const project=lab(id)
  const db=new DatabaseSync(databaseFile(project),{readOnly:true})
  try{
    db.exec('BEGIN')
    const a=audit(db),r2=files(media(project))
    const digest=hash([id,a.lock,a.data,r2])
    return {...a,r2,project,view:{id,...a.info,digest}}
  }finally{db.close()}
}
// Private operator display. Never emit the random owner, bodies or media keys.
export const diagnose=id=>inspect(id).view

async function verifyMedia(project,items){
  // Start Miniflare only on the newly created copy, never on the evidence.
  const {Miniflare,convertV4MiniflareOptions}=await import('miniflare')
  const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:4759,cf:false,telemetry:{enabled:false},modules:true,
    script:'export default {fetch(){return new Response(null,{status:403})}}',
    resourcePersistencePath:state(project),r2Buckets:{MEDIA:'chia-lin-local-site-media-1229'}}))
  try{
    const bucket=await mf.getR2Bucket('MEDIA')
    const keys=[]
    let cursor
    do{
      const page=await bucket.list({cursor})
      keys.push(...page.objects.map(o=>o.key))
      cursor=page.truncated?page.cursor:undefined
    }while(cursor)
    assert.equal(hash(keys.sort()),hash(items.map(r=>r.storage_key).sort()),'Object set mismatch')
    for(const row of items){
      const o=await bucket.get(row.storage_key)
      assert(o&&row.status==='ready'&&o.size===row.size&&o.httpMetadata.contentType===row.mime_type,'Media mismatch')
      const bytes=Buffer.from(await o.arrayBuffer())
      assert(bytes.length===row.size&&row.content_hash==='sha1:'+createHash('sha1').update(bytes).digest('hex'),'Object content mismatch')
    }
  }finally{await mf.dispose()}
}

function reviewed(source,decision,before,approved){
  const {row,byId,info}=source
  assert(info.operation==='publish'&&row?.status==='published'&&!row.deleted_at,'Need a known publication')
  assert(before&&approved&&before!==approved,'Need independent revision IDs')
  for(const id of [before,approved]){
    const revision=byId.get(id)
    assert(revision?.entry_id===row.id&&revision.collection===info.collection,'Wrong revision owner')
  }
  const live=row.live_revision_id,draft=row.draft_revision_id
  assert(decision==='published'&&live===approved&&draft===null||
    decision==='pending'&&live===before&&draft===approved,'Outcome disagrees with review')
}

export async function recover(id,digest,decision,first,second,confirmation){
  assert.equal(confirmation,'--frozen-and-reviewed','Stop all writers and review both languages and versions first')
  const source=inspect(id)
  assert(source.lock&&source.view.digest===digest,'Missing or changed incident')
  let chosen=source
  if(decision==='backup'){
    chosen=inspect(first)
    assert(!chosen.lock&&chosen.view.digest===second,'Need the reviewed unlocked backup')
    assert(chosen.data===source.data&&chosen.r2===source.r2,'Backup differs. Keep isolated and reconcile separately')
  }else reviewed(source,decision,first,second)

  const target=emptyFour(4758)
  const src=databaseFile(chosen.project),dest=resolve(state(target),'d1/miniflare-D1DatabaseObject',basename(src))
  assert(!fs.existsSync(state(target))&&target.id!==id)
  fs.mkdirSync(dirname(dest),{recursive:true})
  safe(dirname(dest))
  const from=new DatabaseSync(src,{readOnly:true})
  try{await backup(from,dest)}finally{from.close()}
  fs.cpSync(media(chosen.project),media(target),{recursive:true,force:false,errorOnExist:true})
  const copy=inspect(target.id)
  assert(copy.data===chosen.data&&copy.r2===chosen.r2&&hash(copy.lock??null)===hash(chosen.lock??null),'Unexpected copy')
  await verifyMedia(target,chosen.items)
  assert(diagnose(id).digest===digest,'Source changed while copying')
  if(chosen===source){
    // This exclusive transaction exists only on a new, stopped SQLite
    // simulator copy. No transaction control or repair route in the Worker.
    const db=new DatabaseSync(databaseFile(target))
    try{
      db.exec('BEGIN EXCLUSIVE')
      assert(audit(db).data===source.data,'Target changed')
      const result=db.prepare('DELETE FROM chia_reference_write WHERE id=1 AND token=? AND acquired_at=?')
        .run(source.lock.token,source.lock.acquired_at)
      assert.equal(result.changes,1)
      const checked=audit(db)
      assert(!checked.lock&&checked.data===source.data,'Unexpected recovery changes')
      db.exec('COMMIT')
    }finally{if(db.isTransaction)db.exec('ROLLBACK');db.close()}
  }
  const final=inspect(target.id)
  assert(!final.lock&&final.data===source.data&&!fs.existsSync(resolve(state(target),'kv')))
  assert(diagnose(id).digest===digest,'Source changed. Do not use result')
  return {target,decision,verified:final.info,dataSHA256:final.data,sourcePreserved:true,sessionStoreCopied:false}
}

if(import.meta.main){
  const [operation,...args]=process.argv.slice(2)
  try{
    if(operation==='inspect'&&args.length===1)console.log(JSON.stringify(diagnose(args[0]),null,2))
    else if(operation==='restore'&&args.length===6){
      const {target,...result}=await recover(...args)
      console.log(JSON.stringify({...result,isolatedCopy:target.id,switched:false},null,2))
    }else throw Error()
  }catch(e){
    // Map known conditions only. Never print assertions, paths or SQL.
    const message=[
      [/Inactive reference|unresolved target|Unresolved draft target/,'引用目標已刪除、不存在或語系不符。'],
      [/reviewed unlocked backup|Backup differs/,'備份未確認、仍持鎖或與事故資料有差異。'],
      [/Missing or changed incident|Source changed/,'沒有鎖或事故摘要已改變，請重新檢查來源。'],
      [/known publication|revision IDs|Wrong revision owner|Outcome disagrees/,'無法核實發布動作、原正式版或核准版本。'],
      [/Object |Media mismatch/,'媒體清單、內容或類型不符。'],
      [/Stop all writers/,'須先停止全部寫入並完成人工覆核。'],
    ].find(([pattern])=>pattern.test(e.message))?.[1]
    console.error('已停止。'+(message??'請核對參數、檔案及正式稿與修訂是否一致。')+'保留來源並隔離未完成的副本。',e.code??e.name)
    process.exitCode=1
  }
}
