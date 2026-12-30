// Recompute the tables from raw local measurements. Cost cases are assumptions.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { order, read, save } from './perf4b-build.mjs'
import { quantile } from './perf4b.mjs'
import { root } from './runtime.mjs'

const builds=read('builds')
const summary={http:{},chrome:{},forecast:{},lines:{}}
for(const group of ['before','unindexed','after']){
  const data=read('http-'+group)
  assert.ok(data.complete && data.build===builds[group==='before'?'before':'after'].build)
  assert.equal(Object.keys(data.outages).length,15)
  for(const {failed,recovered} of Object.values(data.outages)){
    assert.equal(failed.status,503)
    assert.ok(failed.cache.includes('no-store') && failed.retry==='60')
    assert.ok([200,404].includes(recovered.status))
  }
  const metrics=summary.http[group]={}
  for(const [key,rows] of Object.entries(data.probes)){
    const {d1,items,status}=rows[0]
    assert.equal(rows.length,3)
    for(const row of rows) assert.deepEqual(row.d1,d1)
    assert.ok(d1.queries>0 && d1.read>0 && !d1.written && !d1.missing)
    const times=data.timings[key]
    assert.equal(times.length,20)
    assert.ok(times.every(t=>t.status===status && t.bytes===t.decoded))
    const p50=quantile(times.map(t=>t.ttfb))
    const p95=quantile(times.map(t=>t.ttfb),.95)
    assert.equal(p50,data.summary[key].p50)
    assert.equal(p95,data.summary[key].p95)
    metrics[key]={...d1,status,items,p50,p95,bytes:quantile(times.map(t=>t.bytes))}
  }
}
const pages=['home','list','detail','detail']
for(const version of order) {
  const data=read('browser-'+version)
  assert.ok(data.complete && data.build===builds[version].build)
  assert.ok(Object.values(data.media).every(m=>m.status===200 && m.d1?.missing===0 && !m.d1.read && !m.d1.written))
  assert.equal(data.visits.length,42)
  const browser=summary.chrome[version]={}
  for(const width of [1440,390]) for(const key of new Set(data.visits.map(v=>v.key))) {
    const subset=data.visits.filter(v=>v.width===width && v.key===key)
    assert.equal(subset.length,3)
    assert.ok(subset.every(v=>!v.issues.length && !v.unfinished.length && !v.overflow && !v.eagerSearch))
    const stats=browser[width+'-'+key]={}
    for(const field of ['requests','bytes','media','images','imageBytes','ttfb','fcp','lcp','load','cls']) {
      stats[field]=+quantile(subset.map(v=>v[field])).toFixed(field==='cls'?5:0)
    }
  }
  const totals=summary.forecast[version]={}
  const metrics=summary.http[version]
  const rows=pages.reduce((sum,key)=>sum+metrics[key].read,0)
  const queries=pages.reduce((sum,key)=>sum+metrics[key].queries,0)
  const media=pages.reduce((sum,key)=>sum+browser['1440-'+key].media,0)
  const operations=pages.length+media
  const mb=n=>Math.max(0,n)/1e6
  totals.visit={rows,queries,media,operations}
  totals.dailyVisitsBeforeD1Limit=Math.floor(5e6/rows)
  totals.dailyVisitsBeforeWorkerLimit=Math.floor(1e5/operations)
  totals.cases=[1000,10000,100000,500000].map(users=>{
    const reads=rows*users,requests=users*operations
    const paid=cpu=>+(5+0.30*mb(requests-1e7)+.02*mb(requests*cpu-3e7)+.001*mb(reads-25e9)).toFixed(2)
    return {users,reads,requests,dailyReads:Math.ceil(reads/30),dailyRequests:Math.ceil(requests/30),
      paid10:paid(10),paid20:paid(20),r2Reads:users*media,extraR2:+(.36*Math.ceil(mb(users*media-1e7))).toFixed(2)}
  })
}
const rail=read('rail')
assert.ok(rail.complete && rail.runs.length===12 && rail.noJs.every(row=>row.open===44))
summary.rail={}
for(const width of [1440,390]) for(const key of ['list','category']) {
  const subset=rail.runs.filter(v=>v.width===width && v.key===key)
  assert.ok(subset.length===3 && subset.every(v=>v.activeButtons===44 && v.issues.length===0))
  const stats=summary.rail[width+'-'+key]={}
  for(const field of ['requests','bytes','media','images','imageBytes','ttfb','fcp','lcp','load','cls']) {
    stats[field]=+quantile(subset.map(v=>v[field])).toFixed(field==='cls'?5:0)
  }
  assert.equal(stats.media,summary.chrome.after[width+'-'+key].media)
  assert.deepEqual(rail.http[key].probe.d1,read('http-after').probes[key][0].d1)
}
assert.ok(read('spot').complete)
const getLines=(dir,file)=>existsSync(resolve(dir,file))?
  readFileSync(resolve(dir,file),'utf8').split(/\r?\n/).map(s=>s.trim()).filter(Boolean):[]
function compare(a,b){
  let row=new Uint32Array(b.length+1)
  for(const line of a){
    const last=row
    row=new Uint32Array(b.length+1)
    b.forEach((s,i)=>{row[i+1]=s===line?last[i]+1:Math.max(last[i+1],row[i])})
  }
  return {before:a.length,after:b.length,added:b.length-row.at(-1),removed:a.length-row.at(-1),net:b.length-a.length}
}
const sources={
  load:['src/site/catalogue.ts','src/pages/api/catalogue.json.ts','src/pages/api/inquiry.ts','src/inquiry/preview.ts','public/mix/boot.js','public/mix/catalog-data.js'],
  mixed:['src/site/content.ts','src/site/resolve.ts','src/pages/[...path].astro','public/mix/catalog.js','public/mix/site.js'],
  ddl:['scripts/perf4b-index.mjs'],
  bench:readdirSync(resolve(root,'scripts')).filter(f=>/^perf4b.*\.mjs$/.test(f)&&f!=='perf4b-index.mjs').map(f=>'scripts/'+f)
}
const original=resolve(root,'../chia-lin-astro-site')
for(const [group,files] of Object.entries(sources)) {
  const items=Object.fromEntries(files.map(file=>[file,compare(getLines(original,file),getLines(root,file))]))
  const totals={}
  for(const item of Object.values(items)) for(const [key,value] of Object.entries(item)) totals[key]=(totals[key]??0)+value
  summary.lines[group]={totals,items}
}
save('summary',summary)
console.log(summary.forecast)
