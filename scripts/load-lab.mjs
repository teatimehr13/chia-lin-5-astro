// Initialize a private offline master, close it, then copy only its stopped
// Miniflare state. Never copy from a live database or overwrite a working site.
import {lab,astro,root} from './runtime.mjs'
import {session} from './local.mjs'
import {import175} from './import175.mjs'
import {existsSync,readFileSync,writeFileSync,cpSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
const marker=resolve(root,'.local/master-id')
export function master(){
  const id=readFileSync(marker,'utf8').trim()
  assert.match(id,/^full-[a-f0-9]{8}-[a-f0-9]{3}$/)
  return {id,dir:resolve(root,'.local',id),kind:'full'}
}
export function cloneState(project){
  const source=master()
  assert.ok(existsSync(resolve(source.dir,'complete')))
  const from=resolve(source.dir,'.local/db',source.id)
  const to=resolve(project.dir,'.local/db',project.id)
  assert.ok(!existsSync(to),'An initialized site already exists. Never replace it.')
  cpSync(from,to,{recursive:true,errorOnExist:true,force:false})
}
if(import.meta.main){
  const p=existsSync(marker)?master():lab('full')
  const start=new Date()
  const done=resolve(p.dir,'complete')
  if(!existsSync(done)){
    writeFileSync(marker,p.id)
    console.log('Private data initialization',p.id)
    const server=await astro(p,'dev',4624)
    let api,result
    try{
      api=await session({setup:true,origin:'http://localhost:4624'})
      result=await import175(api,(...info)=>{
        console.log(...info)
        writeFileSync('.local/progress.json',JSON.stringify({time:new Date(),info}))
      })
      await api('/auth/logout','POST',{})
    }finally{await server.close()}
    const info={start,finish:new Date(),id:p.id,requests:api.trace.length,products:Object.keys(result.products).length,
      categories:Object.keys(result.categories).length,media:result.mediaCount,stats:result.stats,ms:result.ms}
    writeFileSync('evidence/import175.json',JSON.stringify(info,null,2))
    writeFileSync(done,'closed')
    console.log(info)
  }
  if(!existsSync(resolve(root,'.local/db/interactive')))cloneState({id:'interactive',dir:root})
}
