import {createServer} from 'node:net'
import {upgradeStudio} from './settings-install.mjs'
// The only long-lived editor is loopback-only. A new working store is made once.
// On restart back up before adding fields. A missing or ambiguous database must not reseed.
import { makeFour } from './four-lab.mjs'
import { root,astro } from './runtime.mjs'
import { databaseFile } from './d1-install.mjs'
import { resolve,basename,dirname } from 'node:path'
import { existsSync,cpSync,readFileSync,readdirSync,writeFileSync,mkdirSync,realpathSync } from 'node:fs'
import assert from 'node:assert/strict'
import { DatabaseSync,backup } from 'node:sqlite'
assert.equal(basename(root),'chia-lin-5-astro')
const port=4799
// Keep production mail, external routing and test switches out of the editor.
for(const k of Object.keys(process.env))if(/^(CHIA_|LAB_|CLOUDFLARE_|CF_API|INQUIRY_|TURNSTILE_|LINE_|BREVO_|RESEND_)/.test(k))delete process.env[k]
const folder=resolve(root,'.local/db')
const file=resolve(root,'.local/studio.json')
const install=async()=>{
  if(existsSync(file))return JSON.parse(readFileSync(file,'utf8'))
  assert(!existsSync(folder)||!readdirSync(folder).some(name=>/^full-/.test(name)),'Missing studio.json, existing studio requires manual inspection')
  const source=makeFour('studio',port)
  const db=databaseFile(source)
  const store=resolve(source.dir,'.local/db',source.id)
  const dir=resolve(folder,source.id)
  assert(!existsSync(dir))
  mkdirSync(folder,{recursive:true})
  assert.equal(realpathSync(folder),folder)
  const key=db.slice(store.length+1)
  // Copy only the catalogue and media from a stopped lab. Never import
  // sessions, other preview databases, caches, logs or observability state.
  mkdirSync(dir)
  const target=resolve(dir,key)
  mkdirSync(dirname(target),{recursive:true})
  const original=new DatabaseSync(db,{readOnly:true})
  try{await backup(original,target)}finally{original.close()}
  const restored=new DatabaseSync(target,{readOnly:true})
  try{
    assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    assert.equal(restored.prepare('SELECT COUNT(*) n FROM ec_products').get().n,176)
    assert.equal(restored.prepare('SELECT COUNT(*) n FROM media').get().n,224)
    assert.equal(restored.prepare('SELECT COUNT(*) n FROM chia_reference_write').get().n,0)
  }finally{restored.close()}
  cpSync(resolve(store,'v3/r2'),resolve(dir,'v3/r2'),{recursive:true,force:false,errorOnExist:true})
  const data={id:source.id,key,created:new Date(),initial:source.conversion.after}
  writeFileSync(file,JSON.stringify(data,null,2),{flag:'wx'})
  return data
}
const {id,key}=await install()
assert.match(id,/^full-[0-9a-f]{8}-[0-9a-f]{3}$/)
const dir=resolve(folder,id)
const db=resolve(dir,key)
assert(db.startsWith(dir+'\\')&&db.endsWith('.sqlite')&&realpathSync.native(db)===db)
assert.equal(realpathSync.native(resolve(dir,'v3/r2')),resolve(dir,'v3/r2'))
// Do not run the offline upgrade if a previous editor still owns the port.
const lock=createServer()
await new Promise((ready,fail)=>lock.once('error',fail).listen(port,'127.0.0.1',ready))
try { await upgradeStudio(db,folder) } finally { await new Promise(done=>lock.close(done)) }
process.env.CHIA_STUDIO='1'
const server=await astro({id,dir:root,kind:'full'},'dev',port)
console.log('http://localhost:'+port+'/','pid',server.pid)
writeFileSync(resolve(root,'.local/active.json'),JSON.stringify({started:new Date(),pid:server.pid,wrapper:process.pid,id,port}))
for(const listener of ['SIGINT','SIGTERM'])process.once(listener,()=>server.close())
