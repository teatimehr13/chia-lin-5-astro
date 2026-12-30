import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {writeFileSync,mkdirSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {makeFour} from './four-lab.mjs'
import {astro,root} from './runtime.mjs'
import {databaseFile} from './d1-install.mjs'
import {session} from './local.mjs'

export function lab4d(mode,port,legacy=false){
  assert.ok([4670,4671,4672,4673,4688,4689].includes(port))
  const project=makeFour('model',port,{legacy})
  const origin='http://localhost:'+port
  const report={started:new Date(),mode,id:project.id,port,steps:[]}
  mkdirSync(root+'/evidence/4d',{recursive:true})
  const save=(phase,result)=>{
    report.steps.push({phase,result})
    writeFileSync(root+'/evidence/4d/model-'+mode+'-'+project.id+'.json',JSON.stringify(report,null,2)+'\n')
    console.log(phase,JSON.stringify(result).slice(0,230))
  }
  const offline=fn=>{
    const db=new DatabaseSync(databaseFile(project))
    try{return fn(db)}finally{db.close()}
  }
  const run=async fn=>{
    const server=await astro(project,'dev',port)
    try{
      const api=await session({origin})
      try{await fn(api)}finally{await api('/auth/logout','POST',{}).catch(()=>{})}
    }finally{await server.close();await delay(2100)}
  }
  const expect=async(name,invoke,status,code)=>{
    let out,actual
    try{out=await invoke();actual={status:200}}
    catch(e){
      if(!e.status)throw e
      actual={status:e.status,code:e.message.match(/"code":"([^"]+)"/)?.[1]}
    }
    save(name,actual)
    assert.equal(actual.status,status)
    if(code)assert.equal(actual.code,code)
    return out
  }
  const complete=()=>{
    report.passed=true
    save('complete',{finished:new Date()})
  }
  return {project,origin,save,offline,run,expect,complete}
}
