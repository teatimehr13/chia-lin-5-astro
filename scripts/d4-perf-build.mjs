import {makeFour} from './four-lab.mjs'
import {astro,digest,root} from './runtime.mjs'
import {resolve,dirname} from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
export const out=resolve(root,process.env.P5_FRONT_FINAL==='1'?'evidence/5/front-final':'evidence/5/front')
fs.mkdirSync(out,{recursive:true})
export const save=(name,value)=>fs.writeFileSync(resolve(out,name+'.json'),JSON.stringify(value,null,2))
export const read=name=>JSON.parse(fs.readFileSync(resolve(out,name+'.json')))
const ports={previous:4735,current:4736}
const fingerprint=dir=>{
  const hash=createHash('sha256')
  for(const folder of ['src','public'])for(const entry of fs.readdirSync(resolve(dir,folder),{recursive:true,withFileTypes:true}).filter(r=>r.isFile()).sort((a,b)=>a.parentPath.localeCompare(b.parentPath)||a.name.localeCompare(b.name))){
    const file=resolve(entry.parentPath,entry.name)
    hash.update(file.slice(dir.length)).update(fs.readFileSync(file))
  }
  return hash.digest('hex')
}
async function build(version){
  assert.ok(Object.hasOwn(ports,version))
  const start=new Date(),legacy=version==='previous',port=ports[version]
  const {dir,id}=makeFour('perf',port,{})
  if(legacy)for(const folder of ['src','public']) {
    // Keep Phase 5 files out of the control build. This newly created
    // directory belongs to the disposable lab, never to the original site.
    assert.match(id,/^full-[a-f0-9]{8}-[a-f0-9]{3}$/)
    assert.equal(dir,resolve(root,'.local',id))
    fs.renameSync(resolve(dir,folder),resolve(dir,'retained-'+folder))
    fs.cpSync(resolve(root,'../chia-lin-4d-astro',folder),resolve(dir,folder),{recursive:true})
  }
  console.log(id,version,start)
  const source=fingerprint(dir)
  assert.equal(source,fingerprint(legacy?resolve(root,'../chia-lin-4d-astro'):root))
  const cli=process.env.npm_execpath??resolve(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js')
  const result=spawnSync(process.execPath,[cli,'run','build'],{cwd:dir,windowsHide:true,encoding:'utf8',
    env:{...process.env,LAB_STATE:id,ASTRO_TELEMETRY_DISABLED:'1',WRANGLER_SEND_METRICS:'false',npm_config_offline:'true',npm_config_cache:resolve(root,'.npm-cache')}})
  if(result.status!==0)console.error(result.error,result.stderr?.slice(-1800),result.stdout?.slice(-900))
  assert.equal(result.status,0)
  save('build-'+version,{id,port,start,source,original:fingerprint(legacy?resolve(root,'../chia-lin-4d-astro'):root),node:process.version,build:digest(dir),finish:new Date()})
}
export async function serve(version){
  const data=read('build-'+version)
  const {id,port}=data
  assert.match(id,/^full-[a-f0-9]{8}-[a-f0-9]{3}$/)
  assert.equal(port,ports[version])
  const project={id,dir:resolve(root,'.local',id),kind:'full'}
  assert.equal(digest(project.dir),data.build)
  assert.equal(fingerprint(project.dir),data.source)
  const server=await astro(project,'preview',port)
  return {...server,project,origin:'http://localhost:'+port,data}
}
if(import.meta.main)for(const version of process.argv.slice(2))await build(version)
