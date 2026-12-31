import {readFileSync as read,writeFileSync,mkdirSync,mkdtempSync,realpathSync} from 'node:fs'
import {join,resolve,basename,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {verifiedProject,isolatedEnv} from './p6a-account.mjs'
import {recheck as verifyPrior} from './p5-cloud-check.mjs'
import inputs from '../ops/cloud-inputs.json' with {type:'json'}
const root=resolve(import.meta.dirname,'..'),local=join(root,'.local'), control=join(local,'p6a-control')
const hash=b=>createHash('sha256').update(b).digest('hex')
const site='chia-lin-trial-p6a',origin='https://'+site+'.henry-web-studio.workers.dev'
const orig=join(local,'real-hf887y',basename(root)),folder=mkdtempSync(join(local,'real-')),base=join(folder,basename(root))
assert.equal(verifyPrior(orig,'cloud-SYutET').outputSHA256,'752837004a06f4b43679f9875f65de8739f3f3b08b743b0846562397cef98a92')
const readSafe=f=>{assert.equal(realpathSync.native(f),f);return read(f)}
const get=k=>JSON.parse(readSafe(join(control,site+'-'+k+'.json')))
const put=(file,b)=>{mkdirSync(dirname(file),{recursive:true});assert.equal(realpathSync.native(dirname(file)),dirname(file));writeFileSync(file,b,{flag:'wx'})}
const {id:account}=verifiedProject()
const db=get('db'),kv=get('private')
assert(db.name===site+'-db'&&kv.title===site+'-session-private')
// Keep the private worker pinned. Build the admin with the current Vite
// plugins and check that the private setup lock remains exactly as pinned.
const privateOverrides=new Set(['src/worker.ts'])
const config=readSafe(join(root,'astro.config.mjs')).toString()
const setupLock=readSafe(join(orig,'astro.config.mjs')).toString().split(/\r?\n/).find(line=>line.includes('import.meta.env.CHIA_LOCK_SETUP'))
assert(setupLock && config.split(/\r?\n/).includes(setupLock),'Private setup lock changed')
assert(config.includes('medicineOptions()'),'Missing medicine picker adjustment')
const out={}
for(const f of inputs.files){
 const data=readSafe(join(privateOverrides.has(f)?orig:root,f))
 put(join(base,f),data);out[f]=hash(data)
}
for(const f of inputs.files.filter(f=>!privateOverrides.has(f))){
 assert.equal(out[f],hash(readSafe(join(root,f))),f)
}
for(const f of ['ops/cloud-inputs.json','ops/cloud-example.json','cms/start.sql','src/images/access.sql','src/inquiry/schema.sql','scripts/p5-init.mjs','scripts/p5-cloud-check.mjs','scripts/p5-cloud.mjs']){
 let data=readSafe(join(root,f))
 if(f==='scripts/p5-cloud.mjs')data=Buffer.from(data.toString().replace("join(local,'cloud-cache')","join(root,'../../cloud-cache')"))
 put(join(base,f),data)
}
const {build}=await import(pathToFileURL(join(base,'scripts/p5-cloud.mjs')))
const {recheck}=await import(pathToFileURL(join(base,'scripts/p5-cloud-check.mjs')))
const log=console.log
console.log=()=>{}
const {id,report}=await build({site,origin,account,db:db.id,kv:kv.id,phase:'private',plan:'free',ingress:'none',transport:'email-line',email:'off'},{delivery:origin})
console.log=log
const checked=recheck(base,id)
assert(checked.sourceSHA256===hash(JSON.stringify(out))&&checked.outputSHA256===report.outputSHA256)
const cwd=join(base,'.local',id,'prebuilt')
const r=spawnSync(process.execPath,[join(root,'node_modules/cf/bin/cf'),'deploy','--prebuilt','--dry-run','--no-provision'],{cwd,env:isolatedEnv(),windowsHide:true,encoding:'utf8',timeout:90000,maxBuffer:8000000})
const s=r.stdout+'\n'+r.stderr
const gzipKB=Number(s.match(/gzip:\s*([\d.]+)/i)?.[1])
log({status:r.status,gzipKB,dry:s.includes('--dry-run: exiting now.'),id,folder:basename(folder)})
assert(r.status===0&&s.includes('--dry-run: exiting now.')&&gzipKB>0&&gzipKB<3072)
const result={site,dir:basename(folder),id,source:checked.sourceSHA256,digest:checked.outputSHA256,gzipKB}
put(join(control,site+'-sorting-build.json'),JSON.stringify(result))
log(result)
