// Rebuild from the reviewed, synthetic source only. Nothing is uploaded.
import {readFileSync as load,writeFileSync,mkdtempSync,realpathSync,mkdirSync} from 'node:fs'
import {join,resolve,dirname,basename} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {verifiedProject} from './p6a-account.mjs'
import {stageNative} from './p6a-native-stage.mjs'
import {privacyCheck} from './p6a-build.mjs'
import allow from '../ops/cloud-inputs.json' with {type:'json'}
const root=resolve(import.meta.dirname,'..'),local=join(root,'.local'),control=join(local,'p6a-control')
const site='chia-lin-trial-p6a',origin='https://'+site+'.henry-web-studio.workers.dev'
const hash=b=>createHash('sha256').update(b).digest('hex')
const read=p=>{assert(realpathSync.native(p)===p);return load(p)}
const get=key=>JSON.parse(read(join(control,site+'-'+key+'.json')))
function put(p,b){
  mkdirSync(dirname(p),{recursive:true})
  assert(realpathSync.native(dirname(p))===dirname(p))
  writeFileSync(p,b,{flag:'wx'})
}
if(import.meta.main){
  const native=process.argv[2]==='--native'
  const qa=process.argv[2]==='--qa'
  assert.equal(process.argv.length,native||qa?3:2)
  const bucket=get('bucket'),db=get('db'),boot=get('bootstrap'),priv=get('private')
  assert(bucket.name===site+'-media'&&db.name===site+'-db'&&boot.title===site+'-session-bootstrap'&&priv.title===site+'-session-private')
  assert.notEqual(boot.id,priv.id)
  const {id:account}=verifiedProject()
  const input=JSON.parse(read(join(root,'evidence/6a/build-p6a-7CEoue.json')))
  assert.equal(input.builder,hash(read(join(root,'scripts/p6a-build.mjs'))))
  const src=join(local,'p6a-7CEoue',basename(root))
  const folder=mkdtempSync(join(local,'p6a-')),base=join(folder,basename(root))
  const snapshot={},original={}
  for(const file of allow.files){
    let b=read(join(src,file))
    original[file]=hash(b)
    if(native&&file==='src/worker.ts')b=stageNative(b,get('policy'))
    if(qa&&file==='src/worker.ts')b=await (await import('./p6a-qa-stage.mjs')).stageQA(b)
    snapshot[file]=hash(b)
    put(join(base,file),b)
  }
  assert.equal(hash(JSON.stringify(original)),input.staged)
  const staged=hash(JSON.stringify(snapshot))
  assert.equal(native||qa,staged!==input.staged)
  for(const file of ['ops/cloud-inputs.json','ops/cloud-example.json','cms/start.sql','src/images/access.sql','src/inquiry/schema.sql',
    'scripts/p5-init.mjs','scripts/p5-cloud-check.mjs','scripts/p5-cloud.mjs']){
    let b=read(join(root,file))
    if(file==='scripts/p5-cloud.mjs')b=Buffer.from(b.toString().replace("join(local,'cloud-cache')","join(root,'../../cloud-cache')"))
    if(file==='ops/cloud-inputs.json')b=Buffer.from(JSON.stringify({...allow,seedSHA256:snapshot['cms/seed.json']},null,2)+'\n')
    assert.equal(hash(read(join(src,file))),hash(b))
    put(join(base,file),b)
  }
  const {build}=await import(pathToFileURL(join(base,'scripts/p5-cloud.mjs')))
  const {recheck}=await import(pathToFileURL(join(base,'scripts/p5-cloud-check.mjs')))
  const reports={}
  const result={base:basename(folder),source:input.source,staged,native,qa,site,origin,offline:false,reports}
  console.log(result.base)
  for(const [phase,ns] of qa?[['private',priv]]:native?[['bootstrap',boot]]:[['bootstrap',boot],['private',priv]]){
    const {id,report}=await build({site,origin,account,db:db.id,kv:ns.id,phase,plan:'free',ingress:'none',transport:'off',email:'off'})
    assert.equal(recheck(base,id).outputSHA256,report.outputSHA256)
    assert.equal(report.sourceSHA256,staged)
    reports[phase]={id,...report,privacy:privacyCheck(base,id)}
  }
  const data=JSON.stringify(result,null,2)+'\n'
  put(join(folder,'trial.json'),data)
  put(join(root,'evidence/6a/cloud','bound-'+result.base+'.json'),data)
  console.log('Verified',result.base)
}
