/** Closed, synthetic Phase 6A exercise. No arguments, URL, original DB open,
 *  external secrets, network client, scheduler, site switch or active studio. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join,resolve,dirname,basename} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {randomBytes,createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'

const root=resolve(import.meta.dirname,'..')
const local=join(root,'.local'), privateDir=join(local,'p6a-g'), out=join(root,'evidence/6a/g')
const state='p6a-lab-yZrd9Q', build='p6a-7CEoue'
const sample=join(local,state), trialPath=join(local,build,'trial.json')
const staged=join(local,build,'chia-lin-5-astro')
const hash=b=>createHash('sha256').update(b).digest('hex')
const read=p=>{
  assert(fs.realpathSync.native(p)===p&&fs.lstatSync(p).isFile())
  return fs.readFileSync(p)
}
const put=(p,b)=>{
  fs.mkdirSync(dirname(p),{recursive:true})
  assert(fs.realpathSync.native(dirname(p))===dirname(p))
  fs.writeFileSync(p,b,{flag:'wx',mode:0o600})
}
const json=p=>JSON.parse(read(p))
const paths=(p)=>fs.readdirSync(p,{recursive:true,withFileTypes:true}).flatMap(e=>{
  assert(e.isFile()||e.isDirectory())
  return e.isFile()?[join(e.parentPath,e.name).slice(p.length+1)]:[]
}).sort()
function frozen(copyTo){
  const manifest=[]
  for(const service of ['d1','r2'])for(const f of paths(join(sample,service))){
    const bytes=read(join(sample,service,f))
    manifest.push(hash(bytes))
    // Miniflare ID "test" becomes the media binding expected by the P5 tool.
    if(copyTo)put(join(copyTo,service,f.replace(/^test[\\/]/,'chia-lin-local-site-media-1229/')),bytes)
  }
  return {files:manifest.length,sha256:hash(JSON.stringify(manifest))}
}
const files=['p5-backup','p5-backup-data','runtime','local','provision','four-lab','d1-install',
  'd4-model','d4-ui-install','p5-inquiry-install']
async function setup(dir){
  const {recheck}=await import('./p5-cloud-check.mjs')
  const trial=json(trialPath),lab=json(join(root,'evidence/6a',state+'.json'))
  assert(trial.offline&&trial.base===build&&lab.complete&&lab.trial===build&&lab.state===state&&
    !lab.meter&&lab.withdrawn&&lab.accepted===4&&lab.outside===0)
  for(const name of ['bootstrap','private']){
    const info=trial.reports[name],r=recheck(staged,info.id)
    assert(!r.deployAuthorized&&r.outputSHA256===info.outputSHA256&&lab.hashes[name]===r.outputSHA256)
  }
  for(const f of ['src','cms','public'])for(const fp of paths(join(staged,f)))
    put(join(dir,f,fp),read(join(staged,f,fp)))
  for(const f of ['tsconfig.json','package-lock.json','astro.config.mjs','cloudflare.config.ts','package.json'])
    put(join(dir,f),read(join(staged,f)))
  const tools={}
  for(const f of files){
    const file='scripts/'+f+'.mjs',b=read(join(root,file))
    tools[f]=hash(b)
    put(join(dir,file),b)
  }
  // Required by lab() imports only. No real product fixtures or credentials.
  for(const f of ['products','paths'])put(join(dir,'fixtures',f+'.json'),'[]')
  return {build,state,outputs:lab.hashes,trialSHA256:hash(read(trialPath)),tools,
    runner:hash(read(import.meta.filename))}
}
const load=(dir,f)=>import(pathToFileURL(join(dir,'scripts',f+'.mjs')).href)
function database(file,fn,write=false){
  const db=new DatabaseSync(file,{readOnly:!write})
  try{return fn(db)}finally{db.close()}
}
function counts(db){
  const count=table=>db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n
  const result=Object.fromEntries(['users','credentials','auth_challenges','auth_tokens','_emdash_api_tokens',
    'audit_logs','chia_inquiry','chia_inquiry_limit','chia_reference_write','media','revisions','ec_products']
    .map(k=>[k,count(k)]))
  result.live=count("ec_products WHERE status='published' AND deleted_at IS NULL")
  result.withdrawn=count("ec_products WHERE status<>'published' AND code='SAMPLE-EDIT'")
  result.received=count("chia_inquiry WHERE email='accepted' AND line='accepted'")
  result.siteSetup=count("options WHERE name IN ('emdash:setup_complete','emdash:site_url')")
  result.fk=count('pragma_foreign_key_check')
  return result
}
const milliseconds={}
let step='prepare'
async function timed(name,fn){
  step=name
  const start=performance.now()
  const value=await fn()
  milliseconds[name]=Math.round(performance.now()-start)
  return value
}

async function test(run){
  const report={started:new Date(),node:process.version,milliseconds,rejected:[]}
  const dir=join(run,'chia-lin-5-astro')
  report.input=await timed('stage',()=>setup(dir))
  const vault=join(dir,'.local','backup5')
  const {backup,openBundle,restore,transfer,stage,release}=await load(dir,'p5-backup')
  const {emptyFour}=await load(dir,'four-lab')
  const {databaseFile}=await load(dir,'d1-install')
  const {dump,authorUpdates,replay}=await load(dir,'p5-backup-data')
  const source=emptyFour(4742),dbDir=join(source.dir,'.local/db',source.id,'v3')
  const first=frozen()
  await timed('copyFrozen',()=>assert.deepEqual(frozen(dbDir),first))
  const file=databaseFile(source)
  const reject=(label,fn,reason)=>{
    step=label
    assert.throws(fn,reason)
    report.rejected.push(label)
  }
  const before=report.source=database(file,counts)
  assert(before.users===1&&before.credentials===1&&before.live===175&&before.withdrawn===1&&before.media===2&&before.received===4)
  const key=()=>randomBytes(32).toString('hex')
  const original=key(),second=key()
  process.env.P5_BACKUP_KEY=original
  process.env.P5_TRANSFER_KEY=second
  const rec=await timed('daily',()=>backup(source.id,true))
  const today=await timed('dedup',()=>backup(source.id,true))
  assert.equal(today.alreadyVerifiedToday,rec.name)
  const encrypted=read(join(vault,rec.name))
  const verified=await timed('verify',()=>openBundle(rec.name,encrypted))
  assert.equal(rec.release,release())
  assert.equal(rec.sha256,hash(encrypted))
  const fault=Buffer.from(encrypted)
  fault[32]^=1
  reject('damaged',()=>openBundle(rec.name,fault),/authenticate/)
  reject('truncated',()=>openBundle(rec.name,encrypted.subarray(0,-10)),/authenticate/)
  process.env.P5_BACKUP_KEY=key()
  reject('wrongKey',()=>openBundle(rec.name,encrypted),/authenticate/)
  process.env.P5_BACKUP_KEY=original
  process.env.P5_TRANSFER_KEY=original
  reject('reusedKey',()=>transfer(rec.name),assert.AssertionError)
  process.env.P5_TRANSFER_KEY=second
  const cross=await timed('transfer',()=>transfer(rec.name))
  reject('stageRecovery',()=>stage(rec.name,false),assert.AssertionError)
  const clean=openBundle(cross.name)
  assert.deepEqual(verified.objects,clean.objects)
  assert.equal(cross.release,rec.release)
  const oldId=database(file,db=>db.prepare('SELECT id FROM users').get().id)
  assert(!clean.statements.join('\n').includes(oldId))
  const rows=db=>{
    const payload=[]
    for(const t of [...db.prepare('SELECT slug FROM _emdash_collections ORDER BY slug').all().map(c=>'ec_'+c.slug),
      'revisions','media','_emdash_menus','_emdash_menu_items']){
      assert(/^[a-z_]+$/.test(t))
      payload.push([t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()
        .map(({author_id,edited_by,...fields})=>fields)])
    }
    return hash(JSON.stringify(payload))
  }
  report.contentWithoutAuthor=database(file,rows)
  for(const data of [rec,cross]){
    const mode=data.mode
    const target=await timed(mode+'Restore',()=>restore(data.name))
    const restored=databaseFile(target.target)
    const values=database(restored,counts)
    assert.deepEqual(target.summary,data.summary)
    assert(!target.sessionCopied&&!target.switched)
    assert.equal(database(restored,rows),report.contentWithoutAuthor)
    assert.equal(database(restored,db=>dump(db,mode).summary.sqlSHA256),data.summary.sqlSHA256)
    if(mode==='recovery'){
      for(const k of ['users','credentials','chia_inquiry','chia_inquiry_limit','audit_logs','siteSetup','received'])
        assert.equal(values[k],before[k])
    }else{
      for(const k of ['users','credentials','chia_inquiry','chia_inquiry_limit','audit_logs','siteSetup','received'])
        assert.equal(values[k],0)
      reject('missingAuthor',()=>replay(clean.statements,db=>authorUpdates(db,{})),/Missing account/)
    }
    for(const k of ['auth_tokens','auth_challenges','_emdash_api_tokens','chia_reference_write','fk'])assert.equal(values[k],0)
    const {name,expired,...meta}=data
    report[mode]={...meta,batches:target.batches,readback:values,sessionCopied:false,switched:false}
  }
  const countFiles=fs.readdirSync(vault).length
  const lockFile=join(vault,source.id+'.lock')
  put(lockFile,'test')
  reject('jobLock',()=>backup(source.id),{code:'EEXIST'})
  fs.unlinkSync(lockFile)
  const blobDir=join(dbDir,'r2/chia-lin-local-site-media-1229/blobs')
  const path=join(blobDir,fs.readdirSync(blobDir)[0])
  assert(/^[a-f0-9]{80}$/.test(basename(path)))
  const bytes=read(path),damaged=Buffer.from(bytes)
  damaged[0]^=1
  fs.writeFileSync(path,damaged)
  reject('damagedR2',()=>backup(source.id),/sha1:/)
  fs.writeFileSync(path,bytes)
  database(file,db=>db.exec("INSERT INTO chia_reference_write(id,token) VALUES(1,'test')"),true)
  reject('sourceLock',()=>backup(source.id),/Lock, lease/)
  reject('dailyLock',()=>backup(source.id,true),/Lock/)
  delete process.env.P5_BACKUP_KEY
  delete process.env.P5_TRANSFER_KEY
  assert.equal(fs.readdirSync(vault).length,countFiles)
  assert.deepEqual(frozen(),first)
  report.originalUnchanged=first
  report.sameDayVerified=true
  report.finished=new Date()
  put(join(out,basename(run)+'.json'),JSON.stringify(report,null,2)+'\n')
}
if(import.meta.main){
  try{
    assert.equal(process.argv.length,2)
    if(process.env.P6A_LOCAL_G_RUN){
      assert(/^run-[a-zA-Z0-9]{6}$/.test(process.env.P6A_LOCAL_G_RUN))
      const run=join(privateDir,process.env.P6A_LOCAL_G_RUN)
      assert(fs.realpathSync.native(run)===run&&!fs.existsSync(join(run,'chia-lin-5-astro')))
      await test(run)
    }else{
      fs.mkdirSync(privateDir,{recursive:true})
      assert.equal(fs.realpathSync.native(privateDir),privateDir)
      const run=fs.mkdtempSync(join(privateDir,'run-'))
      const env={P6A_LOCAL_G_RUN:basename(run),HOME:run,USERPROFILE:run,TEMP:run,TMP:run,TMPDIR:run}
      for(const k of ['PATH','SystemRoot','ComSpec'])env[k]=process.env[k]
      const r=spawnSync(process.execPath,[import.meta.filename],{cwd:run,env,encoding:'utf8',windowsHide:true,timeout:120000})
      if(r.status!==0){
        console.error('Local exercise stopped',r.status,r.error?.code,r.stderr?.match(/(?:E[A-Z_]{3,}|[A-Za-z]+Error)/g)?.slice(-5),r.stdout?.match(/Failed [a-zA-Z0-9_ -]{1,100}/)?.[0]??'runtime')
        process.exitCode=1
      }else console.log('Verified',basename(run))
    }
  }catch(e){
    const stack=e.stack?.match(/(?:p[56][a-z0-9-]+|d4-model)\.mjs:\d+/g)?.map(s=>s.replace('.mjs:','-')).slice(0,3)
    console.log('Failed',step,e.name,e.code??'',...(stack??[]))
    process.exitCode=1
  }
}

