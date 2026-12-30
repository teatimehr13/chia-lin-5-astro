// Assumptions for capacity planning. This is not a live account or invoice.
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const measured=JSON.parse(readFileSync('evidence/4d/reads.json','utf8'))
assert.ok(measured.ok)
const journeys=measured.results.map(({mode,probes:p})=>{
 const sequence=['home','list','detail','contact',p.lookup?'lookup':'selected','quote']
 const sum=k=>sequence.reduce((acc,name)=>acc+p[name][k],0)
 return {mode,sequence,queries:sum('queries'),rows:sum('read'),writes:sum('written')}
})
const d=journeys.find(row=>row.mode==='4d')
const usage=[]
const round=n=>Number(n.toFixed(4))
const excess=(n,million)=>Math.max(0,n/1e6-million)
for(const visits of [1000,10000,100000,500000])for(const originFraction of [1,0.2]){
 const worker=visits*(6+31),cpu=worker*8,reads=visits*d.rows,objects=Math.round(visits*31*originFraction)
 const requestsUSD=excess(worker,10)*.30,cpuUSD=excess(cpu,30)*.02,readsUSD=excess(reads,25000)*.001
 const r2USD=Math.ceil(excess(objects,10))*.36
 const paidUSD=5+requestsUSD+cpuUSD+readsUSD+r2USD
 usage.push({visits,originFraction,worker,cpu,reads,objects,requestsUSD:round(requestsUSD),cpuUSD:round(cpuUSD),readsUSD,r2USD:round(r2USD),paidUSD:round(paidUSD),
   withinFreeCountsOnly:worker<=30*100000&&reads<=30*5e6})
}
const assumptions={
  '4b':[[22,34],[10,5],[24,4]],
  '4d1':[[30,34],[10,5],[33,5]],
  '4d':[[44,32],[11,5],[31,5.1]],
  'wp':[[26,35],[10,6],[15,3.5]]
}
const business=[]
for(const n of [1,10,30,50]){
 for(const [mode,phases] of Object.entries(assumptions)){
 const [develop,operate,upgrade]=phases.map(([a,b])=>round(a+b*n))
 const annual=mode==='wp'?5760*n+32*(n===1?49:n===10?149:249):1920*n
 const buildCost=Math.round(develop*1000+600*n),yearCost=Math.round(operate*1000+840*n+annual),upgrades=Math.round(upgrade*1000)
 const threeYears=buildCost+3*(yearCost+upgrades)
 business.push({n,mode,develop,operate,upgrade,annual,buildCost,yearCost,upgrades,threeYears,contribution:192000*n-threeYears})
 }
}
const out={basis:'Local D1 data + explicit scenarios in PHASE-4D-REPORT.md',journeys,usage,assumptions,business}
writeFileSync('evidence/4d/cost.json',JSON.stringify(out,null,2))
console.table(journeys);console.table(usage);console.table(business)
