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
// Only the private runtime and protected admin adaptations come from the
// verified base. All public assets and components follow the working tree.
const privateOverrides=new Set(['astro.config.mjs','cloudflare.config.ts','src/worker.ts','src/admin2a/editor.css','src/admin2a/editor.mjs'])
const out={}
for(const f of inputs.files){
 let data=readSafe(join(privateOverrides.has(f)?orig:root,f))
 if(f==='cloudflare.config.ts'){
   const cfg=data.toString().replace('INQUIRY_MODE: bindings.text("mock")','INQUIRY_MODE: bindings.text("access"), INQUIRY_DELIVERY: bindings.secret()').replace('RESEND_API_KEY','BREVO_API_KEY')
   assert(cfg.includes('INQUIRY_DELIVERY: bindings.secret()'))
   data=Buffer.from(cfg)
 }
 put(join(base,f),data);out[f]=hash(data)
}
for(const f of inputs.files.filter(f=>f.startsWith('public/')||f.startsWith('src/site/'))){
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
const {id,report}=await build({site,origin,account,db:db.id,kv:kv.id,phase:'private',plan:'free',ingress:'none',transport:'off',email:'off'})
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
put(join(control,site+'-confirmation-build.json'),JSON.stringify(result))
log(result)

