// Read counts on a fresh, local copy. No REST, GraphQL transport or monitor sweep.
import {readFileSync, realpathSync, writeFileSync, readdirSync, mkdtempSync, mkdirSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {join,resolve,basename} from 'node:path'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {usageStatus,limits} from './p5-monitor.mjs'
const root=resolve(import.meta.dirname,'..'), local=join(root,'.local'), temp=join(local,'p6a-g')
const check=file=>{assert(realpathSync.native(file)===file);return file}
const read=file=>readFileSync(check(file),'utf8')
const sha=text=>createHash('sha256').update(text).digest('hex')
const ops=read(join(root,'scripts/p5-acquire.mjs'))
const rates=['await wait(320)','LIMIT 50','rows.length<50','?per_page=100','await readDB(query)','await list()']
for(const text of rates)assert(ops.includes(text))
for(const text of rates.slice(-2))assert.equal(ops.split(text).length,3)
const skip=ops.split('const skipped=new Set((')[1].split(").split(' ')")[0].match(/'[^']*'/g)
const omitted=new Set(skip.map(t=>t.slice(1,-1)).join('').split(' '))
assert.equal(omitted.size,11)
mkdirSync(temp,{recursive:true})
const dir=mkdtempSync(join(check(temp),'counts-'))
const source=check(join(local,'p6a-lab-sTOgI7/d1/miniflare-D1DatabaseObject'))
const files=readdirSync(source).filter(f=>/^[0-9a-f]{64}\.sqlite$/.test(f))
assert.equal(files.length,1)
for(const suffix of ['','-wal','-shm']){
  const f=files[0]+suffix
  writeFileSync(join(dir,f),readFileSync(check(join(source,f))),{flag:'wx'})
}
const db=new DatabaseSync(join(dir,files[0]),{readOnly:true})
const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND sql IS NOT NULL AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'").all()
assert.equal(tables.length,85)
function count(table){
  assert.match(table,/^[a-zA-Z_][a-zA-Z0-9_]*$/)
  return db.prepare('SELECT COUNT(*) AS n FROM "'+table+'"').get().n
}
const included=tables.filter(r=>!omitted.has(r.name))
const sqlPerPass=3+included.reduce((n,t)=>n+1+Math.floor(count(t.name)/50),0)
const gets=count('media'),lists=2*Math.max(1,Math.ceil(gets/100)),requests=2*sqlPerPass+lists+gets
assert.equal(gets,2)
db.close()
const now=Date.parse('2026-12-30T00:00:00Z')
const required=[...Object.keys(limits('free')),'errors5xx','cpuFailures','cronFailures']
const sample={at:new Date(now).toISOString(),plan:'free',...Object.fromEntries(required.map(k=>[k,0]))}
const status=(data,elapsed=0)=>usageStatus(data,'free',now+elapsed)
const monitor={
  required:required.length,
  missingImage:status({...sample,images:null}).usage,
  missingLine:status({...sample,lineMonth:null}).usage,
  at25h:status(sample,25*3600000).usage,after25h:status(sample,25*3600000+1).usage,
  low:status({...sample,workerRequests:69999}).workerRequests,
  warn:status({...sample,workerRequests:70000}).workerRequests,
  high:status({...sample,workerRequests:90000}).workerRequests
}
assert.deepEqual(Object.values(monitor).slice(1),[2,2,0,2,0,1,2])
const round=n=>Number(n.toFixed(2))
const years=(min,max)=>[round(min),round(max)]
const floor=2*3+52*10/60+4*2+3,ceiling=2*5+52*15/60+4*3+5
const yearlyHours={
  fixed:years(floor,ceiling),
  manualDaily:years(floor+365*2/60,ceiling+365*4/60),
  conditionalWeeklyBilling:years(floor+52*5/60,ceiling+52*10/60),
  dailyManualPlus5MinFreeze:years(floor+365*7/60,ceiling+365*9/60),
  conditionalWeeklyBillingPlus5MinDailyFreeze:years(floor+52*5/60+365*5/60,ceiling+52*10/60+365*5/60),
}
const report={node:process.version,runner:sha(read(import.meta.filename)),acquire:sha(ops),
  monitorSource:sha(read(join(root,'scripts/p5-monitor.mjs'))),
  modelOnly:{sqlPerPass,passes:2,gets,lists,requests,delayPerCallMs:320,delayTotalMs:requests*320},
  monitor,yearlyHours}
const folder=join(root,'evidence/6a/g')
mkdirSync(folder,{recursive:true})
writeFileSync(join(check(folder),basename(dir)+'.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log(basename(dir),JSON.stringify(report))
