import {DatabaseSync,backup} from 'node:sqlite'
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {databaseFile} from './d1-install.mjs'
import {approvalSQL} from '../src/images/access.ts'
import {roles,mediaKey} from '../src/images/pictures.ts'
import {auditSQL} from './p5-monitor.mjs'
import {createHash} from 'node:crypto'

const root=resolve(import.meta.dirname,'..'), base=resolve(root,'evidence/5')
const read=path=>JSON.parse(readFileSync(resolve(base,path)))
const id=process.argv[2]
assert.match(id,/^full-[0-9a-f]{8}-[0-9a-f]{3}$/)
const site=read('production-'+id+'/summary.json'), inquiry=read('inquiry-cost.json')
assert(site.complete && !site.errors.length && site.id===id)
for(const f of ['access.ts','pictures.ts'])assert.deepEqual(readFileSync(resolve(root,'src/images',f)),
  readFileSync(resolve(root,'.local',id,'src/images',f)),'Rerun production with current image rules')
const visits=read('front/browser.json').visits.filter(v=>v.version==='current')
const dbFile=databaseFile({id,dir:resolve(root,'.local',id)})
const dir=mkdtempSync(resolve(root,'.local/monitor-'))
const path=resolve(dir,'d1/miniflare-D1DatabaseObject')
mkdirSync(path,{recursive:true})
const source=new DatabaseSync(dbFile,{readOnly:true})
try {
  await backup(source,resolve(path,'88bf68ae7c160547e76fc32dcd8596e6c3a1b1d721f9de44da87338a696c7b7e.sqlite'))
} finally {source.close()}
const mf=new Miniflare(convertV4MiniflareOptions({
  host:'127.0.0.1',port:4771,cf:false,telemetry:{enabled:false},resourcePersistencePath:dir,
  modules:true,script:'export default {fetch(){return new Response(null,{status:403})}}',
  d1Databases:{DB:'chia-lin-local-site-db-1229'}
}))
const metrics=site.metrics
const sum=(names,field)=>names.reduce((n,key)=>n+metrics[key][field],0)
const keys=['home','list','detail','contact','lookup','quote']
const six={rows:sum(keys,'read'),queries:sum(keys,'queries')}
assert.equal(six.rows,site.sixSteps)
const out={at:new Date(),localOnly:true,id,source:site.source,six,images:[],variants:new Set(Object.values(roles).flatMap(r=>r.widths)).size,
  approvalSQLSHA256:createHash('sha256').update(approvalSQL).digest('hex')}
try {
  const db=await mf.getD1Database('DB')
  const audit=await db.prepare(auditSQL).all()
  assert.equal(audit.meta.rows_written,0)
  out.audit={reads:audit.meta.rows_read,writes:audit.meta.rows_written,flags:audit.results[0]}
  out.queryPlan=(await db.prepare('EXPLAIN QUERY PLAN '+approvalSQL).bind('sample').all()).results.map(r=>r.detail)
  const all=(await db.prepare('SELECT storage_key FROM media WHERE status=?').bind('ready').all()).results
  assert(all.length>0)
  const stats=new Map()
  for(const {storage_key:key} of all){
    const {results,meta}=await db.prepare(approvalSQL).bind(key).all()
    assert(!meta.rows_written && Number.isSafeInteger(meta.rows_read))
    stats.set(key,{allowed:!!results.length,read:meta.rows_read})
  }
  const summarize=rows=>({count:rows.length,min:Math.min(...rows),max:Math.max(...rows),total:rows.reduce((a,b)=>a+b,0)})
  for(const allowed of [true,false]){
    const rows=[...stats.values()].filter(s=>s.allowed===allowed).map(s=>s.read)
    out[allowed?'allowed':'denied']=rows.length?summarize(rows):{count:0}
  }
  for(const key of keys.slice(0,4)){
    const samples=visits.filter(v=>v.key===key).map(v=>v.times.filter(t=>t.path.startsWith('/_image?')).map(t=>{
      const href=new URL(t.path,'http://localhost').searchParams.get('href')
      assert(mediaKey.test(href))
      const item=stats.get(href.split('/').at(-1))
      assert(item?.allowed)
      return item.read
    }))
    assert.equal(samples.length,6)
    const totals=samples.map(arr=>arr.reduce((a,b)=>a+b,0))
    out.images.push({key,samples:samples.length,count:samples.map(a=>a.length),totals,
      perImage:samples.flat().length?summarize(samples.flat()):{count:0}})
  }
}finally{await mf.dispose()}

const count=out.images.reduce((n,row)=>n+Math.max(...row.count),0)
const imageRows=out.images.reduce((n,row)=>n+Math.max(...row.totals),0)
const reads=six.rows+imageRows, requests=6+count
out.trip={requests,reads,queries:six.queries+count,imageRows,count}
out.withoutOtherTraffic={freeDayMax:Math.floor(Math.min(100000/requests,5000000/reads)),
  freeDay70:Math.floor(.7*Math.min(100000/requests,5000000/reads))}
const round=value=>Math.round(value*10000)/10000
const excess=(n,max,usd)=>Math.max(0,n-max)*usd/1e6
out.scenarios=[]
for(const trips of [100,1000,3000,10000,30000]){
  const monthly=trips*30
  const req=requests*monthly, readsMonth=reads*monthly, gets=count*monthly
  const cost=cpuMs=>round(5+excess(req,1e7,.3)+excess(req*cpuMs,3e7,.02)+excess(readsMonth,25e9,.001)
    +Math.ceil(Math.max(0,gets-1e7)/1e6)*.36)
  out.scenarios.push({trips,dailyWorker:trips*requests,dailyD1:trips*reads,monthlyWorker:req,monthlyR2B:gets,
    paidUSD5ms:cost(5),paidUSD25ms:cost(25)})
}
out.contactExtra=inquiry.first
out.probesPerDay={everyMinutes:15,requests:96*3,d1ReadsExcludingAudit:96*sum(['home','index','contact'],'read'),
  auditReadsAtSampleVolume:96*out.audit.reads}
writeFileSync(resolve(base,'monitor-cost.json'),JSON.stringify(out,null,2)+'\n')
console.log(out)
