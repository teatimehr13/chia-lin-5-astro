import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { cpSync, mkdirSync, existsSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { createServer } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { session } from './local.mjs'
import { provision } from './provision.mjs'

export const root=resolve(import.meta.dirname,'..')
export const lab=(kind)=>{
  assert.ok(['native','serial','search','conflict','metrics','policy','regress','full'].includes(kind))
  const id=kind+'-'+randomUUID().slice(0,12)
  const dir=resolve(root,'.local',id)
  assert.ok(!existsSync(dir))
  mkdirSync(dir,{recursive:true})
  for(const name of ['package.json','tsconfig.json','astro.config.mjs','cloudflare.config.ts','cms','src','public']){
    // Re-exercise Phase 2A's original HTML assertions with its own pages,
    // and the current product model, policies, components and installed CMS.
    const baseline=['regress','policy','conflict','native','search'].includes(kind)
    const pages=resolve(root,'src/pages')
    cpSync(resolve(root,name),resolve(dir,name),{recursive:true,filter:file=>!baseline||file!==pages})
    if(name==='src'&&baseline) cpSync(resolve(root,'scripts/phase2a-pages'),resolve(dir,'src/pages'),{recursive:true})
  }
  // The parent has already generated public assets. Each nested lab must
  // serve its own immutable asset set (including the legacy control).
  const pkgFile=resolve(dir,'package.json')
  const pkg=JSON.parse(readFileSync(pkgFile,'utf8'))
  delete pkg.scripts.prebuild
  delete pkg.scripts.predev
  writeFileSync(pkgFile,JSON.stringify(pkg,null,2)+'\n')
  cpSync(resolve(root,'fixtures/paths.json'),resolve(dir,'fixtures/paths.json'))
  return {id,dir,kind}
}
export function digest(dir) {
  const base=resolve(dir,'.cloudflare/output/v1')
  const h=createHash('sha256')
  for(const file of readdirSync(base,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).map(f=>resolve(f.parentPath,f.name)).sort()) {
    h.update(file.slice(base.length)).update(readFileSync(file))
  }
  return h.digest('hex')
}

export async function astro(project,mode,port){
  const {id,dir,kind}=project
  const args=[resolve(root,'node_modules/astro/bin/astro.mjs'),mode]
  if(mode!=='build'){
    assert.ok(Number.isInteger(port)&&port>=4602&&port<4800&&![4616,4699].includes(port))
    const test=createServer().listen(port,'127.0.0.1')
    await once(test,'listening')
    await new Promise(resolve=>test.close(resolve))
    args.push('--host','127.0.0.1','--port',String(port))
  }
  const child=spawn(process.execPath,args,{cwd:dir,windowsHide:true,stdio:['ignore','pipe','pipe'],
    env:{...process.env,LAB_NATIVE:kind==='native'?'1':'0',LAB_STATE:id,ASTRO_TELEMETRY_DISABLED:'1',WRANGLER_SEND_METRICS:'false'}})
  let log=''
  for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{log=(log+b).slice(-900000)})
  const ended=once(child,'exit')
  const close=async()=>{
    if(child.exitCode===null && child.signalCode===null)child.kill()
    await ended
  }
  const flags=()=>({sqliteBusy:/SQLITE_BUSY|database is locked/i.test(log),sessionError:/Failed to get session commit token/i.test(log),
    d1Error:/D1_ERROR/.test(log),stopped:child.exitCode!==null||child.signalCode!==null})
  try{
    if(mode==='build'){
      const [status]=await ended
      if(status!==0)throw Error('Build failed')
      return digest(dir)
    }
    // Parallel disposable Vite roots each have cold dependency caches.
    // Limit startup separately from every HTTP and browser assertion.
    const readyBy=Date.now()+150000
    while(Date.now()<readyBy){
      if(flags().stopped) throw Error('Server exited')
      if(log.includes('127.0.0.1:'+port+'/') || log.includes('connected.')){
        const r=await fetch('http://localhost:'+port+'/robots.txt',{signal:AbortSignal.timeout(2000)}).catch(()=>null)
        if(r?.ok)return {pid:child.pid,close,flags,catalogError:()=>log.split(/\r?\n/).find(l=>l.includes('Catalogue unavailable'))?.slice(0,210)}
      }
      await wait(300)
    }
    throw Error('Local startup timeout')
  } catch(e) {
    await close()
    // Log fragments only before any admin request. Never copy cookies or login links.
    console.error(log.split(/\r?\n/).filter(l=>!/cookie|password|token|https?:|secret/i.test(l)).slice(-24).map(l=>l.slice(0,170)).join('\n'))
    throw e
  }
}
export async function startDev(project,port) {
  const origin='http://localhost:'+port
  const server=await astro(project,'dev',port)
  try{
    const api=await session({origin,setup:true})
    const ids=await provision(api)
    return {server,api,ids,origin}
  }catch(e){await server.close();throw e}
}

if(import.meta.main){
  assert.equal(process.argv[2],'native')
  const project=lab('native')
  const {server,api}=await startDev(project,4611)
  try{
    await api('/auth/logout','POST',{})
    const signal=resolve(root,'.local',project.id+'.done')
    writeFileSync(resolve(root,'.local/native-run.txt'),project.id)
    console.log('Native test ready',project.id)
    for(let s=0;s<1200&&!existsSync(signal);s++)await wait(1000)
  }finally{await server.close()}
}
