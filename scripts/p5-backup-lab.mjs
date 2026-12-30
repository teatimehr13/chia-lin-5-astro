// Every test uses a new, isolated copy and throwaway in-memory keys.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {resolve} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as wait} from 'node:timers/promises'
import {root,astro} from './runtime.mjs'
import {makeFour} from './four-lab.mjs'
import {databaseFile} from './d1-install.mjs'
import {actor,email,port,preview,secret,windowVars} from './p5-auth-lab.mjs'
import {authorMap,authorUpdates,dump,sha,hash} from './p5-backup-data.mjs'
import {backup,transfer,restore,stage,openBundle} from './p5-backup.mjs'

assert.equal(port,4742,'Supply --backup')
for(const k of Object.keys(process.env))if(/^(P5_|CHIA_|LAB_|CLOUDFLARE_|CF_API|INQUIRY_|TURNSTILE_|EMAIL_|LINE_|BREVO_|RESEND_)/.test(k))delete process.env[k]
process.env.ASTRO_TELEMETRY_DISABLED='1'
process.env.WRANGLER_SEND_METRICS='false'
const keys={P5_BACKUP_KEY:secret(),P5_TRANSFER_KEY:secret()}
const set=()=>Object.assign(process.env,keys)
const clear=()=>{for(const k of Object.keys(keys))delete process.env[k]}
const source=makeFour('backup',port)
const vault=resolve(root,'.local/backup5')
const report={started:new Date(),localOnly:true,source:source.id,node:process.version,checks:[],events:[],complete:false}
const output=resolve(root,'evidence/5/backup-'+source.id+'.json')
const note=message=>{
  report.checks.push({message,at:new Date()})
  fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n')
  console.log(message)
}
function dbAt(p,fn){
  const db=new DatabaseSync(databaseFile(p))
  try{return fn(db)}finally{db.close()}
}
const front=async(page,summary)=>{
  const read=async path=>{
    const response=await page.request.get('http://localhost:'+port+path,{maxRedirects:0})
    assert.equal(response.status(),200)
    return response
  }
  const zh=await (await read('/index.json')).json(),en=await (await read('/en/index.json')).json()
  const paths=(await (await read('/sitemap.xml')).text()).split('<loc>').length-1
  assert(zh.length===176&&en.length===175&&paths===466)
  assert(zh.some(x=>x.code==='123456')&&!en.some(x=>x.code==='123456'))
  const photo=(await (await read('/api/catalogue.json?lang=zh')).json()).find(x=>x.code==='70').photo
  assert(photo.startsWith('/')&&!photo.startsWith('//'))
  const imageHash=sha(await (await read(photo)).body())
  assert(summary.objects.some(x=>x.sha256===imageHash))
  const views=[]
  for(const route of ['/products/','/en/products/']){
    const r=await page.goto(route)
    assert.equal(r.status(),200)
    assert((await page.locator('body').innerText()).length>100)
    views.push({route,status:r.status()})
  }
  return {views,zh:zh.length,en:en.length,sitemap:paths,photoDigestMatch:true}
}
let server,client
const stop=async()=>{
  if(!server)return
  await server.close()
  assert(server.flags().stopped)
  server=undefined
  await wait(3000)
}
try{
  set()
  const first=backup(source.id,false,2)
  note('Initial authenticated recovery image')
  const moved=transfer(first.name)
  report.transfer=moved
  const pkg=openBundle(moved.name)
  assert(pkg.summary.accounts===0&&pkg.summary.passkeys===0)
  dbAt(source,db=>{
    for(const id of Object.keys(authorMap(db)))assert(!pkg.statements.join('').includes(id))
  })
  const foreign=await restore(moved.name)
  report.imported={id:foreign.target.id,batches:foreign.batches,sessionCopied:foreign.sessionCopied}
  note('Empty local D1 and R2 rebuilt, reopened, verified byte-for-byte, no users or sessions')
  const cross=foreign.target
  clear()
  const cf=resolve(cross.dir,'cloudflare.config.ts')
  fs.writeFileSync(cf,fs.readFileSync(cf,'utf8').replace('env: {','env: { CHIA_SETUP_SECRET: bindings.secret(), CHIA_SETUP_UNTIL: bindings.secret(),'))
  report.bootstrapBuild=await astro(cross,'build')
  const vars=windowVars()
  const headers={'X-Chia-Setup':vars.CHIA_SETUP_SECRET}
  server=await preview(cross,vars)
  client=await actor('new-admin',report.events)
  const {call,create}=client
  await call('/setup/status','GET',undefined,403)
  assert((await call('/setup/status','GET',undefined,200,headers)).needsSetup)
  const setup=await call('/setup','POST',{title:'Local transfer check',includeContent:false},200,headers)
  assert(setup.seedComplete)
  const {options}=await call('/setup/admin','POST',{email:email(),name:'Backup lab'},200,headers)
  const credential=await create(options)
  const {user}=await call('/setup/admin/verify','POST',{credential},200,headers)
  assert.equal(user.role,50)
  await client.cookie()
  report.crossBrowser=await front(client.page,pkg)
  await stop()
  note('Protected bootstrap, new passkey admin, both languages and original media')
  const mapped=dbAt(cross,db=>{
    assert.throws(()=>authorUpdates(db,{}))
    const plan=authorUpdates(db,{'legacy-000001':user.id})
    db.exec('BEGIN EXCLUSIVE')
    try{
      for(const statement of plan)db.exec(statement)
      const data=dump(db)
      assert.equal(data.summary.passkeys,1)
      assert.equal(data.summary.accounts,1)
      const before=dumpForComparison(pkg)
      assert.deepEqual(comparison(db),before)
      db.exec('COMMIT')
      return {statements:plan.length,authors:data.summary.authors,contentUnchanged:true}
    }finally{if(db.isTransaction)db.exec('ROLLBACK')}
  })
  report.mapped=mapped
  note('Incomplete author map refused, all aliases mapped one-to-one without changing the approved or pending text')
  fs.copyFileSync(resolve(root,'cloudflare.config.ts'),cf)
  set()
  report.recovery=backup(cross.id)
  const cleanTransfer=transfer(report.recovery.name)
  assert.equal(cleanTransfer.summary.accounts,0)
  assert.equal(cleanTransfer.summary.passkeys,0)
  report.crossFromRealPasskey={accounts:0,passkeys:0,oldAuthorIdAbsent:true}
  const recovered=await restore(report.recovery.name)
  report.restored={id:recovered.target.id,batches:recovered.batches,sessionCopied:recovered.sessionCopied}
  assert.equal(report.recovery.summary.passkeys,1)
  clear()
  note('Same-site public credential restored in encrypted backup with a fresh, empty session store')
  report.build=await astro(recovered.target,'build')
  server=await preview(recovered.target)
  await call('/auth/me','GET',undefined,401)
  await call('/setup/status','GET',undefined,403,headers)
  await client.login(50)
  assert((await call('/auth/me')).id===user.id)
  report.recoveryBrowser=await front(client.page,pkg)
  await client.logout()
  await stop()
  note('Old cookie refused, setup closed, same passkey signed in again')
  set()
  const again=backup(source.id,false,2)
  assert.equal(again.summary.sqlSHA256,first.summary.sqlSHA256)
  assert.notEqual(again.sha256,first.sha256)
  assert.equal(backup(source.id,true,2).alreadyVerifiedToday,again.name)
  const third=backup(source.id,false,2)
  assert.equal(third.expired,1)
  assert(!fs.existsSync(resolve(vault,first.name)))
  assert(fs.existsSync(resolve(vault,moved.name))&&fs.existsSync(resolve(vault,again.name)))
  note('Daily deduplication, rotation 3 to 2, independent transfer archive retained')
  const bytes=fs.readFileSync(resolve(vault,again.name))
  assert.throws(()=>openBundle(again.name,bytes.subarray(1)))
  bytes[100]^=1
  assert.throws(()=>openBundle(again.name,bytes))
  process.env.P5_BACKUP_KEY=secret()
  await assert.rejects(()=>restore(again.name))
  set()
  assert.throws(()=>stage(again.name,false))
  assert.throws(()=>backup('../outside',false,3))
  const lock=resolve(vault,source.id+'.lock')
  fs.writeFileSync(lock,'test',{flag:'wx'})
  assert.throws(()=>backup(source.id),{code:'EEXIST'})
  fs.unlinkSync(lock)
  dbAt(source,db=>db.exec("INSERT INTO chia_reference_write(id,token) VALUES(1,'test-interruption')"))
  assert.throws(()=>backup(source.id),/Lock/)
  assert.throws(()=>backup(source.id,true),/Lock/)
  assert.deepEqual(openBundle(again.name).summary,again.summary)
  note('Tampering, truncation, wrong key, staging a recovery image, traversal, job lock and residual write lock rejected')
  report.staged=stage(moved.name,false)
  assert.deepEqual(stage(moved.name,true),report.staged)
  assert.throws(()=>stage(moved.name,false),{code:'EEXIST'})
  const dir=resolve(vault,moved.name+'.private')
  fs.truncateSync(resolve(dir,'000000.bin'),0)
  assert.throws(()=>stage(moved.name,true))
  // Dispose only this test's own known, unlinked plaintext files.
  const files=fs.readdirSync(dir)
  assert.equal(fs.realpathSync.native(dir),dir)
  assert.equal(files.length,report.staged.files)
  for(const file of files){
    assert(/^(?:\d{6}\.bin|r2\.json|lengths\.json|d1\.sql)$/.test(file))
    fs.unlinkSync(resolve(dir,file))
  }
  fs.rmdirSync(dir)
  report.complete=true
  note('Private SQL and object staging verified, overwrite and truncated object refused, test plaintext staging removed')
}catch(e){
  report.failed={name:e.name,code:e.code,where:e.stack?.split('\n').filter(l=>l.includes('p5-backup')&&l.includes('at ')).map(l=>l.match(/p5-backup[\w-]*\.mjs:\d+:\d+/)?.[0]).slice(0,6)}
  console.error(report.failed,report.events.at(-1))
  process.exitCode=1
}finally{
  clear()
  await client?.browser.close()
  await stop()
  report.ended=new Date()
  note('Test preview stopped')
}
function comparison(db){
  const collections=db.prepare('SELECT slug FROM _emdash_collections ORDER BY slug').all()
  return hash(['media','revisions','_emdash_menus','_emdash_menu_items',...collections.map(x=>'ec_'+x.slug)].map(name=>{
    assert.match(name,/^[a-z_]+$/)
    return db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all().map(({author_id,edited_by,...row})=>row)
  }))
}
function dumpForComparison(pkg){
  const db=new DatabaseSync(':memory:')
  try{for(const query of pkg.statements)db.exec(query);return comparison(db)}finally{db.close()}
}
