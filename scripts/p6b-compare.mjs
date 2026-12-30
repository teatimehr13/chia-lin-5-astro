// Compare isolated seconds with the browser's actual request windows; no wall-time CPU proxy.
import {readFileSync,writeFileSync,readdirSync} from 'node:fs'
import {resolve,join} from 'node:path'
import assert from 'node:assert/strict'
const base=resolve(import.meta.dirname,'../evidence/6b')
const read=f=>JSON.parse(readFileSync(join(base,f)))
const file=readdirSync(base).filter(x=>/^cpu-\d+\.json$/.test(x)).sort().at(-1)
const data=read(file)
const trace=read(data.trace)
assert(data.singleTarget&&data.worker.verified&&data.readOnly&&trace.complete)
assert(data.cpuFields.find(f=>f.name==='cpuTimeP50').unit==='microseconds')
const times=data.time.cpu
assert(Array.isArray(times)&&times.length===trace.rows.length&&data.usage.workers.requests===times.length)
const seen=new Set()
const groups={},samples=[]
for(const row of trace.rows){
 const start=Date.parse(row.start),end=Date.parse(row.end)
 const aligned=times.filter(r=>Date.parse(r.at)>=Math.floor((start-250)/1000)*1000&&Date.parse(r.at)<=end+250)
 assert(aligned.length===1, row.label+' unmatched or crowded second')
 const event=aligned[0]
 assert(!seen.has(event.at)&&event.requests===1&&event.errors===0&&event.cpu===event.high&&Number.isFinite(event.cpu))
 seen.add(event.at)
 const label=row.label
 const operation=label.startsWith('login.')?label.split('.')[2]:label.split('.')[0]
 const sample={label,time:event.at,cpuMs:event.cpu/1000,startupCpuMs:event.startup/1000,status:row.status}
 samples.push(sample)
 if(['setup','logout','register'].includes(operation))continue
 assert([200,201].includes(row.status))
 ;(groups[operation]??=[]).push(sample.cpuMs)
}
const median=values=>{
 const a=[...values].sort((a,b)=>a-b)
 return +(a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2).toFixed(4)
}
const report={file,trace:data.trace,samples,groups:{}}
for(const name of ['home','listing','detail','options','verify','create','save','publish','upload']){
 const a=groups[name]
 assert(a.length>=3&&a.length<=5)
 report.groups[name]={first:a[0],laterMedian:median(a.slice(1)),median:median(a),values:a,above10:a.filter(x=>x>10).length,laterAbove10:a.slice(1).filter(x=>x>10).length}
}
const name='comparison-'+Date.now()+'.json'
writeFileSync(join(base,name),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log(name,JSON.stringify(report.groups))
console.log('startup > 0',samples.filter(s=>s.startupCpuMs>0).map(s=>[s.label,s.startupCpuMs]))
