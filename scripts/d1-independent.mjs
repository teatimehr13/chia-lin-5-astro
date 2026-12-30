// Only mint a new lab. No caller-supplied project, origin, database or credentials.
import {makeFour} from './four-lab.mjs'
import {astro,root} from './runtime.mjs'
import {session} from './local.mjs'
import {databaseFile} from './d1-install.mjs'
import {resolve,relative} from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'

export const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const status=async(api,path,method='GET',body)=>{
  try{await api(path,method,body);return [api.trace.at(-1).status]}
  catch(error){
    if(!error.status)throw error
    return [error.status,error.message.match(/"code":"([^"]+)"/)?.[1]]
  }
}
export const fingerprint=dir=>Object.fromEntries(['src','public'].map(key=>{
  const files=fs.readdirSync(resolve(dir,key),{recursive:true,withFileTypes:true})
    .filter(f=>f.isFile()).map(f=>relative(dir,resolve(f.parentPath,f.name)).replaceAll('\\','/')).sort()
  const sha=createHash('sha256')
  for(const file of files)sha.update(file+'\0').update(fs.readFileSync(resolve(dir,file))).update('\0')
  return [key,{count:files.length,sha256:sha.digest('hex')}]
}))
export async function run(kind,fn) {
  const phase=process.argv[2]
  assert.ok(['control','candidate'].includes(phase))
  const prior=phase==='control'
  const port={split:4655,product:4657,supplement:4659}[kind]+Number(!prior&&kind!=='supplement')
  assert.ok(Number.isInteger(port)&&port>=4655&&port<=4659)
  const start=new Date()
  const source=prior?resolve(root,'../chia-lin-4b-astro'):root
  const version='backup-4b/interactive'
  const project=makeFour('ind',port,{version})
  const {dir,id}=project
  const origin='http://localhost:'+port
  let stopped=true
  const stem=resolve(root,'evidence/4d1/independent-'+kind+'-'+phase+'-'+id)
  const report={kind,phase,id,version,start,port,node:process.version,steps:[],complete:false}
  const write=()=>fs.writeFileSync(stem+'.json',JSON.stringify(report,null,2)+'\n')
  const log=(test,values)=>{
    report.steps.push({test,values,at:new Date()})
    write()
    console.log(id,test,JSON.stringify(values).slice(0,300))
  }
  const offline=(fn,readOnly=true)=>{
    assert.equal(stopped,true)
    const db=new DatabaseSync(databaseFile(project),{readOnly})
    try {return fn(db)} finally {db.close()}
  }
  if(prior){
    for(const name of ['src','public']){
      // Preserve unused candidate files inside the lab, outside the routed tree.
      fs.renameSync(resolve(dir,name),resolve(dir,'.local','candidate-'+name))
      fs.cpSync(resolve(source,name),resolve(dir,name),{recursive:true})
    }
    const config=resolve(dir,'astro.config.mjs')
    fs.writeFileSync(config,fs.readFileSync(config,'utf8').replace('toolbar: false,',''))
    offline(db=>db.exec('DROP INDEX cl_d1_product_code'),false)
  }
  report.files=fingerprint(dir)
  assert.deepEqual(report.files,fingerprint(source))
  const read=async(path,opts={})=>{
    const url=new URL(path,origin)
    assert.equal(url.origin,origin)
    return fetch(url,{...opts,redirect:'manual'})
  }
  const json=async path=>{
    const r=await read(path)
    assert.equal(r.status,200,path)
    return r.json()
  }
  const serve=async fn=>{
    const server=await astro(project,'dev',port)
    stopped=false
    let api
    try {
      api=await session({origin})
      await fn(api)
    }finally{
      await api?.('/auth/logout','POST',{}).catch(()=>{})
      await server.close()
      await delay(2200)
      stopped=true
      log('stopped',server.flags())
    }
  }
  const dbCheck=db=>({
    integrity:db.prepare('PRAGMA integrity_check').get().integrity_check,
    uniqueIndex:db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name='cl_d1_product_code'").get().n,
    held:db.prepare('SELECT count(*) n FROM chia_reference_write').get().n,
    trigger:db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name LIKE 'ind_%' AND type='trigger'").get().n,
    userDraft:db.prepare("SELECT draft_revision_id FROM ec_news WHERE slug='article-2729'").get().draft_revision_id
  })
  try {
    const initial=offline(dbCheck)
    log('stopped baseline',initial)
    assert.ok(initial.userDraft&&initial.integrity==='ok'&&initial.uniqueIndex===+!prior)
    await fn({serve,offline,log,prior,read,json,origin,stem})
    const final=offline(dbCheck)
    log('stopped final',final)
    assert.deepEqual(final,initial)
    report.complete=true
  } finally {report.end=new Date();write()}
}
