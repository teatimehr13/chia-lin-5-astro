// Preserve the active user's edits, including unpublished revisions. Copy files
// to a private directory, verify stability twice, only then open the copies.
import fs from 'node:fs'
import {resolve,relative,dirname,join} from 'node:path'
import {createHash, randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
const root=resolve(import.meta.dirname,'..')
const src=resolve(root,'../chia-lin-astro-site/.local/db/interactive/v3')
const out=resolve(root,'.local/phase34/v3')
assert(!fs.existsSync(out),'Snapshot exists. Never overwrite a previous state.')
const inventory=dir=>{
 const records={}
 for(const group of ['d1','r2'])for(const f of fs.readdirSync(join(dir,group),{recursive:true,withFileTypes:true})){
   if(!f.isFile()||f.name.endsWith('-shm'))continue
   const file=join(f.parentPath,f.name)
   records[relative(dir,file)]=createHash('sha256').update(fs.readFileSync(file)).digest('hex')
 }
 return records
}
const dbInfo=[]
for(let n=0;n<5;n++){
 const tmp=resolve(root,'.local/snapshot-'+randomUUID())
 const start=inventory(src)
 for(const key of Object.keys(start)){
   const target=join(tmp,key)
   fs.mkdirSync(dirname(target),{recursive:true})
   fs.copyFileSync(join(src,key),target,fs.constants.COPYFILE_EXCL)
 }
 try{assert.deepEqual(start,inventory(tmp));assert.deepEqual(start,inventory(src))}catch{if(n===4)throw Error('Active edits, no consistent snapshot');continue}
 for(const k of Object.keys(start).filter(f=>f.endsWith('.sqlite'))){
   const db=new DatabaseSync(join(tmp,k))
   assert.equal(db.prepare('pragma integrity_check').get().integrity_check,'ok')
   const tables=db.prepare("select name from sqlite_master where type='table'").all().map(t=>t.name)
   if(tables.includes('ec_products')){
     const counts={}
     for(const name of tables.filter(name=>/^ec_\w+$/.test(name)))counts[name]=db.prepare('select count(*) as n,sum(draft_revision_id is not null) as drafts,sum(deleted_at is not null) as trash,max(updated_at) as newest from '+name).get()
     dbInfo.push(counts)
   }
   db.close()
 }
 assert.ok(dbInfo.some(v=>v.ec_products.n>=175))
 fs.mkdirSync(dirname(out),{recursive:true})
 fs.cpSync(tmp,out,{recursive:true,errorOnExist:true,force:false})
 const info={captured:new Date(),tries:n+1,stableFiles:Object.keys(start).length,sourceDigest:createHash('sha256').update(JSON.stringify(start)).digest('hex'),integrity:true,dbInfo}
 fs.writeFileSync(resolve(root,'evidence/4b/snapshot.json'),JSON.stringify(info,null,2))
 console.log(info.captured,JSON.stringify(dbInfo))
 break
}
