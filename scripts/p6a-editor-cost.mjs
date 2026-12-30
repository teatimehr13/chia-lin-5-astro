// Offline attribution by aligned seconds, not a log of individual API costs.
import {readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {percentilesMs} from './p6a-usage.mjs'
const base=resolve(import.meta.dirname,'../evidence/6a/cloud')
const files={admin:'manual-qa-1798601565250',metrics:'editorFinal-1798601951703',projection:'projection-1798601072875'}
const read=key=>JSON.parse(readFileSync(join(base,files[key]+'.json')))
const admin=read('admin'),{time,usage,readOnly,singleTarget}=read('metrics')
assert(readOnly&&singleTarget&&admin.complete&&admin.logout)
assert(admin.rows.length===37&&usage.workers.requests===37&&usage.workers.errors===0&&time.cpu.length===36)
const columns=['readQueries','writeQueries','rowsRead','rowsWritten']
const sum=(rows,k)=>rows.reduce((n,r)=>n+r[k],0)
const count=rows=>Object.fromEntries(columns.map(k=>[k,sum(rows,k)]))
assert.deepEqual(count(time.d1),usage.d1)
const grouped=time.cpu.map((cpu,i)=>{
 const first=Date.parse(cpu.at), next=Date.parse(time.cpu[i+1]?.at??usage.end)
 assert(next>first)
 const offset=sum(time.cpu.slice(0,i),'requests')
 const controls=admin.rows.slice(offset,offset+cpu.requests)
 assert(controls.length===cpu.requests&&controls.every(r=>Math.abs(r.at-first)<=1050))
 const d1=time.d1.filter(r=>Date.parse(r.at)>=first&&Date.parse(r.at)<next)
 const r2=time.r2.filter(r=>Date.parse(r.at)>=first&&Date.parse(r.at)<next)
 return {at:cpu.at,seq:controls.map(r=>r.seq),operation:controls[0].label,status:controls.map(r=>r.status),ms:controls.map(r=>r.ms),
  cpuP50Ms:cpu.cpuTimeP50/1000,cpuP99Ms:cpu.cpuTimeP99/1000,d1:d1.length?count(d1):null,r2Observed:r2.map(r=>r.kind)}
})
assert.deepEqual(grouped.flatMap(g=>g.seq),admin.rows.map(r=>r.seq))
assert.deepEqual(count(grouped.map(g=>g.d1).filter(Boolean)),usage.d1)
const n=grouped.filter(g=>g.seq.length===1&&g.cpuP50Ms>10).length
const summary={files,attribution:'D1 and R2 grouped by interval starting with each Worker second, ending before the next. Concurrent requests kept together. Missing rows are not zero.',above10Single:n,
 dual:grouped.find(g=>g.seq.length===2),http:percentilesMs(admin.rows.map(r=>r.ms)),elapsed:admin.end-admin.start,
 totals:{d1:usage.d1,cpuMs:usage.workers.cpuMs,r2:usage.r2,kv:usage.kv},grouped}
const thumb=grouped.find(g=>g.seq[0]===22)
assert(thumb.operation==='sample thumbnail'&&thumb.status[0]===200&&thumb.d1.rowsRead===2&&thumb.r2Observed[0]==='GetObject')
summary.paidSensitivity={}
for(const [path,{trip,daily}] of Object.entries(read('projection').trips)){
 const perFlow=trip.cpuMs+23*thumb.cpuP50Ms
 summary.paidSensitivity[path]=daily.map(({visits,worker,estimatedReads})=>{
   const cpu30dMs=Math.round(perFlow*visits*30)
   return {visits,worker30d:worker*30,cpu30dMs,readsWithOneBackup:estimatedReads+33723,readsWithBackupAndOneAdminRun:estimatedReads+33723+usage.d1.rowsRead,
    workersPaidUsd30d:+(5+Math.max(0,cpu30dMs-3e7)*.02/1e6+Math.max(0,worker*30-1e7)*.30/1e6).toFixed(2)}
 })
}
const file='editor-cost-'+Date.now()+'.json'
writeFileSync(join(base,file),JSON.stringify(summary,null,2)+'\n',{flag:'wx'})
console.log(file,summary.http,n,summary.elapsed)
for(const g of grouped)if([4,6,9,10,11,12,13,15,18,21,22,23,24,33,36,37].includes(g.seq[0]))console.log(g.seq.join(','),g.ms,g.cpuP50Ms,g.cpuP99Ms,g.d1?Object.values(g.d1).join('/'):null)
for(const [path,rows] of Object.entries(summary.paidSensitivity))console.log(path,rows.map(r=>r.workersPaidUsd30d),rows.at(-1))
