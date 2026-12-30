import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as delay} from 'node:timers/promises'
import {makeFour} from './four-lab.mjs'
import {databaseFile} from './d1-install.mjs'
import {astro} from './runtime.mjs'
import {session} from './local.mjs'
import {createHash} from 'node:crypto'
const port=4684,origin='http://localhost:'+port
const out='evidence/4d1/process-stop.json'
const report={start:new Date(),ok:false,events:[]}
const note=(event,data)=>{console.log(event,data);report.events.push({event,data});writeFileSync(out,JSON.stringify(report,null,2))}
const digest=async()=>{const r=await fetch(origin+'/index.json');assert.equal(r.status,200);return createHash('sha256').update(await r.text()).digest('hex')}
const newLab=()=>makeFour('stop',port,{version:'backup-4b/interactive'})
const project=newLab()
const file=resolve(project.dir,'src/approval/reference.mjs')
const code=readFileSync(file,'utf8')
const marker='if (insert.meta.changes!==1) return busy()'
assert.ok(code.includes(marker))
writeFileSync(file,code.replace(marker,marker+"\n    if (url.searchParams.has('testPause')) await new Promise(resolve=>setTimeout(resolve,90000))"))
const call=async(fn)=>{try{await fn();return 'allowed'}catch(e){return e.message.match(/"code":"(\w+)"/)?.[1]??'closed'}}
let server=await astro(project,'dev',port)
try{
 let api=await session({origin})
 const before=await digest()
 const row=await api('/content/products/product-70')
 const path='/content/products/'+row.item.id
 const pending=call(()=>api(path+'?testPause=1','PUT',{data:{rank:0},_rev:row._rev}))
 let signal=false
 for(let i=0;i<30&&!signal;i++){
   await delay(300)
   signal=(await call(()=>api(path+'/compare')))==='REFERENCE_BUSY'
 }
 assert.ok(signal,'No proof of lock acquisition')
 note('paused after successful admission and before native write',{lab:project.id,signal})
 await server.close()
 const stopped=await pending
 assert.equal(stopped,'closed')
 await delay(2500)
 const db=new DatabaseSync(databaseFile(project),{readOnly:true})
 try{
  const held=db.prepare('SELECT COUNT(*) n FROM chia_reference_write').get().n
  note('forced stop while pending',{held,stopped})
  assert.equal(held,1)
 }finally{db.close()}
 writeFileSync(file,code)
 server=await astro(project,'dev',port)
 api=await session({origin})
 const denied=await call(()=>api(path,'PUT',{data:{rank:1},_rev:row._rev}))
 assert.equal(denied,'REFERENCE_BUSY')
 assert.equal((await api(path))._rev,row._rev)
 assert.equal(await digest(),before)
 note('restart stops new writes, live data and revision unchanged',{denied})
 await api('/auth/logout','POST',{})
 await server.close()
 const restored=newLab()
 server=await astro(restored,'dev',port)
 api=await session({origin})
 assert.equal(await digest(),before)
 assert.equal((await api(path))._rev,row._rev)
 const saved=await api(path,'PUT',{data:{rank:1},_rev:row._rev})
 assert.notEqual(saved._rev,row._rev)
 assert.equal(await digest(),before)
 await api(path+'/discard-draft','POST',{_rev:saved._rev})
 assert.equal(await digest(),before)
 await api('/auth/logout','POST',{})
 report.ok=true;report.end=new Date()
 note('new copy restored from verified backup supports normal save and discard',{lab:restored.id,publicDigest:before})
}finally{await server.close()}
