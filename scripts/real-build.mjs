import {readFileSync as read,writeFileSync,mkdirSync,mkdtempSync,realpathSync} from 'node:fs'
import {join,resolve,basename,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {verifiedProject,isolatedEnv} from './p6a-account.mjs'
import inputs from '../ops/cloud-inputs.json' with {type:'json'}
const root=resolve(import.meta.dirname,'..'),local=join(root,'.local'), control=join(local,'p6a-control')
const hash=b=>createHash('sha256').update(b).digest('hex')
const site='chia-lin-trial-p6a',origin='https://'+site+'.henry-web-studio.workers.dev'
const orig=join(local,'p6a-7CEoue',basename(root)),folder=mkdtempSync(join(local,'real-')),base=join(folder,basename(root))
const readSafe=f=>{assert.equal(f,realpathSync.native(f));return read(f)}
const get=k=>JSON.parse(readSafe(join(control,site+'-'+k+'.json')))
const put=(file,b)=>{mkdirSync(dirname(file),{recursive:true});assert.equal(realpathSync.native(dirname(file)),dirname(file));writeFileSync(file,b,{flag:'wx'})}
const {id:account}=verifiedProject()
const db=get('db'),kv=get('private')
assert(db.name===site+'-db'&&kv.title===site+'-session-private')
const input=JSON.parse(readSafe(join(root,'evidence/6a/build-p6a-7CEoue.json')))
const templates=['astro.config.mjs','cloudflare.config.ts','src/worker.ts','src/admin2a/editor.css','src/admin2a/editor.mjs','src/inquiry/notify.ts','src/inquiry/preview.ts','src/pages/api/inquiry-send.ts','src/pages/api/inquiry.ts','public/mix/inquiry.js','src/site/Inquiry.astro']
const a={},b={},out={}
for(const f of inputs.files){
 const x=readSafe(join(root,f))
 a[f]=hash(x)
 // The original private snapshot predates the static icon component.
 if(f==='src/site/Icon.astro'){
   put(join(base,f),x);out[f]=hash(x)
   continue
 }
 const y=readSafe(join(orig,f))
 b[f]=hash(y)
 let data=templates.includes(f)?Buffer.from(y.toString().replaceAll('Test Site','Chia Lin').replaceAll('測試站藥品','嘉林藥品')):x
 if(templates.includes(f)&&!f.endsWith('Inquiry.astro'))data=y
 if(f==='src/site/Inquiry.astro'){
   const page=x.toString().replace('to this computer.', 'to the private test site.').replace('交給本機處理','交給私有測試站處理')
   assert(page.includes('id="iq-simulate"')&&page.includes('交給私有測試站處理')&&page.includes('id="iq-omit"'))
   data=Buffer.from(page)
 }
 if(f==='src/inquiry/notify.ts'){
   const mock=y.toString().replace('【合成型錄】','【嘉林藥品】')
   assert(mock.includes('【嘉林藥品】')&&mock.includes("e.INQUIRY_MODE!=='mock'"))
   data=Buffer.from(mock)
 }
 if(f==='public/mix/inquiry.js'){
   // Use the current UI with the same private, same-origin transport.
   const form=x.toString().replaceAll("credentials: 'omit'","credentials: 'same-origin'")
     .replaceAll('本機','私有站').replace('Local simulation only.', 'Private simulation only.')
   assert.equal(form.match(/credentials: 'same-origin'/g)?.length,2)
   assert(form.includes("token: live ? token : 'local-test'")&&!form.includes('合成型錄'))
   data=Buffer.from(form)
 }
 put(join(base,f),data);out[f]=hash(data)
}
assert.equal(hash(JSON.stringify(a)),'63b02c48d65aec498ddbb0dec2fe397bc3a406513c86cbf4c6c36bba78c25538')
assert.equal(hash(JSON.stringify(b)),input.staged)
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
put(join(control,site+'-contacthero-build.json'),JSON.stringify(result))
log(result)
