// Read completed private fixtures only. Explore monitoring in memory with
// non-routable synthetic values. No network or notification transport.
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,readdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {databaseFile} from './d1-install.mjs'
import {root} from './runtime.mjs'
import {dump,hash,replay,authorMap} from './p5-backup-data.mjs'
import {auditSQL,limits,sweep} from './p5-monitor.mjs'
import {schema} from './p5-inquiry-install.mjs'
import {approvalSQL} from '../src/images/access.ts'
const dir=resolve(root,'evidence/5')
const files=readdirSync(dir)
const report={start:new Date(),readOnly:true,monitored:'injected',initializations:[],complete:false}
const sha=b=>createHash('sha256').update(b).digest('hex')
report.source=Object.fromEntries(['scripts/p5-backup-data.mjs','scripts/p5-backup.mjs','scripts/p5-monitor.mjs','src/images/access.ts'].map(f=>[f,sha(readFileSync(resolve(root,f)))]))
const out=resolve(dir,'independent-ops-'+Date.now()+'.json')
const save=()=>writeFileSync(out,JSON.stringify(report,null,2)+'\n')
const open=(id,fn)=>{
  assert.match(id,/^full-[0-9a-f]{8}-[0-9a-f]{3}$/)
  const db=new DatabaseSync(databaseFile({id,dir:resolve(root,'.local',id)}),{readOnly:true})
  try{return fn(db)}finally{db.close()}
}
const results=pattern=>files.filter(name=>pattern.test(name)).map(name=>JSON.parse(readFileSync(resolve(dir,name)))).filter(r=>r.complete).sort((a,b)=>Date.parse(b.end)-Date.parse(a.end))
const init=results(/^init-full-.+\.json$/)
const fault=results(/^independent-fault-full-.+\.json$/)[0]
assert(init.length>=2)
const fresh=results(/^independent-blank-full-.+\.json$/)[0]
if(fresh)init.push({project:fresh.copy})
for(const {project:id} of init){
  const row=open(id,db=>{
    const schema=db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*' ORDER BY name").all()
    const triggers=schema.filter(r=>r.name.startsWith('emdash_mu_'))
    const core=schema.filter(r=>!r.name.startsWith('emdash_mu_'))
    const observed={id,schema:hash(schema),schemaObjects:schema.length,mediaTriggers:triggers.length,core:hash(core),media:db.prepare('SELECT count(*) n FROM media').get().n}
    // Legacy-only hash retired after two independent installations differed.
    observed.matchesPreFix=observed.schema==='38b80e4e9291189211b05dd0af7a3e0be5ae875511e123f233913207eacadbb5'
    observed.generatedIndexes=schema.filter(r=>r.name.startsWith('idx_cf_')).length
    try{
      const {summary,statements}=dump(db)
      observed.accepted=true
      observed.sqlSHA256=summary.sqlSHA256
      observed.replayMatched=replay(statements,d=>dump(d).summary.sqlSHA256===summary.sqlSHA256)
    }
    catch(e){observed.accepted=false;observed.reason=e.message.split('\n')[0].slice(0,60)}
    return observed
  })
  report.initializations.push(row)
}
console.log('Init',report.initializations.map(r=>[r.id,r.accepted,r.reason]))
save()
if(fault){
  const id=fault.checks.find(r=>r.operation==='new target').id
  assert(fault.checks.at(-1).sourceHeld===1)
  report.uploadedProduct=open(id,db=>{
    const media=db.prepare('SELECT storage_key FROM media').all()
    const status=db.prepare(approvalSQL)
    const allowed=media.filter(m=>status.get(m.storage_key)).length
    const row={id,images:media.length,allowed,denied:media.length-allowed}
    const count=(db,table)=>db.prepare('SELECT count(*) n FROM '+table).get().n
    row.sourceInquiries=count(db,'chia_inquiry')
    try{
      const {statements,summary}=dump(db)
      row.recovery={accounts:summary.accounts,objects:media.length,tables:summary.tables}
      row.inquiriesRestored=replay(statements,d=>count(d,'chia_inquiry'))
      const move=replay(statements,d=>dump(d,'transfer',authorMap(d)))
      row.transfer=replay(move.statements,d=>Object.fromEntries(['users','credentials','auth_tokens','chia_inquiry','chia_inquiry_limit','audit_logs','media','revisions'].map(t=>[t,count(d,t)])))
    }catch(e){row.checkFailed=e.message.split('\n')[0].slice(0,60)}
    return row
  })
  console.log('Additional media',report.uploadedProduct)
}
const db=new DatabaseSync(':memory:')
db.exec(schema)
db.exec('CREATE TABLE chia_reference_write (id INTEGER PRIMARY KEY, acquired_at TEXT)')
const sql=()=>({...db.prepare(auditSQL).get()})
const healthy=sql()
assert.deepEqual(healthy,{lock:0,mail:0,line:0,cleanup:0})
db.exec("INSERT INTO chia_reference_write VALUES (1,'2000-01-01 00:00:00')")
db.exec("INSERT INTO chia_inquiry(fingerprint,receipt,expires,lease,email,line) VALUES('a','a',1,0,'unknown','pending'),('b','b',1,0,'accepted','unknown'),('c','c',1,unixepoch()+60,'pending','pending')")
const incident=sql()
assert.deepEqual(incident,{lock:1,mail:1,line:1,cleanup:1})
db.close()
const cfg={origin:'https://watch.example.invalid',account:'1'.repeat(32),db:'12345678-1234-1234-1234-012345678901',plan:'free',mode:'closed',from:'from@example.invalid',to:'to@example.invalid',readToken:'read',mailToken:'alert'}
const clock=Date.now()
const usage={at:new Date(clock).toISOString(),plan:'free',...Object.fromEntries(Object.keys(limits('free')).map(k=>[k,0])),errors5xx:0,cpuFailures:0,cronFailures:0}
const changes=[],messages=[]
let selection=incident,fail=false
const sandbox=async (url,request)=>{
  assert(request.redirect==='error'&&request.credentials==='omit')
  const u=new URL(url)
  if(u.origin===cfg.origin){
    assert(request.method==='GET')
    if(u.pathname==='/index.json')return Response.json([{code:'sample',title:'example',url:'/'}])
    const page=u.pathname==='/'?'data-facts="FI" /mix/boot.js':'id="inquiry" data-mode="closed"'
    return new Response(page,{headers:{'Content-Type':'text/html'}})
  }
  if(u.hostname==='api.cloudflare.com'){
    assert.equal(JSON.parse(request.body).sql,auditSQL)
    assert.equal(request.headers.Authorization,'Bearer read')
    if(!selection)throw Error('test timeout')
    return Response.json({success:true,result:[{success:true,results:[selection]}]})
  }
  assert.equal(u.hostname,'api.resend.com')
  assert.equal(request.headers.Authorization,'Bearer alert')
  messages.push(request.headers['Idempotency-Key'])
  if(fail)throw Error('test timeout')
  return Response.json({id:'simulation'})
}
let previous={}
const tick=async (minutes,data)=>{
  const {states,delivery,next,events}=await sweep(cfg,sandbox,data,previous,clock+minutes*60000)
  changes.push({minutes,delivery,events,active:Object.keys(next).filter(k=>k!=='serial')})
  previous=next
  return {states,delivery,next,events}
}
fail=true
const missed=await tick(0,usage)
assert.equal(missed.delivery,'unconfirmed')
fail=false
const sent=await tick(15,usage)
assert.equal(sent.delivery,'accepted')
assert.equal(messages[0],messages[1])
assert.equal((await tick(30,usage)).delivery,'idle')
selection=null
const down=await tick(45,null)
assert(down.next.mail&&down.next.line&&down.next.database&&down.next.usage)
selection=healthy
const partial=await tick(60,{...usage,workerRequests:70000,d1Reads:4500000})
assert(!partial.next.database&&!partial.next.line&&partial.states.workerRequests===1&&partial.states.d1Reads===2)
await tick(75,usage)
assert.deepEqual(Object.keys(previous),['serial'])
report.monitor={healthy,incident,changes,sameKeyAfterUnknown:true}
report.complete=true
report.end=new Date()
save()
console.log(out.split(/[\\/]/).at(-1))
