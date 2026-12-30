import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
function distribution(values){
  const a=values.filter(Number.isFinite).toSorted((x,y)=>x-y)
  if(!a.length)return null
  const p=f=>a[Math.ceil(f*a.length)-1]
  return {n:a.length,avg:Number((a.reduce((s,v)=>s+v,0)/a.length).toFixed(2)),p50:p(.5),p95:p(.95),p99:p(.99),max:a.at(-1)}
}
export function stats(rows){
  const count=fn=>rows.filter(fn).length
  const results={attempts:rows.length,verified:count(r=>r.result==='verified'),failed:count(r=>r.result==='failed'),
    unconfirmed:count(r=>['unconfirmed','unknown'].includes(r.result)),mismatches:count(r=>r.result==='mismatch'),
    conflicts:count(r=>r.put.status===409),full:count(r=>r.full),fullVerified:count(r=>r.full&&r.result==='verified'),
    otherErrors:count(r=>(r.put.status!==200&&r.put.status!==409)||r.get.status!==200),unique: new Set(rows.map(r=>r.expected)).size,
    overlaps:count((r,i)=>i>0&&r.started<rows[i-1].finished),
    put:distribution(rows.map(r=>r.put.ms)),get:distribution(rows.map(r=>r.get.ms)),total:distribution(rows.map(r=>r.elapsedMs)),
    fullTotal:distribution(rows.filter(r=>r.full).map(r=>r.elapsedMs))}
  const calls=rows.flatMap(r=>[r.put,r.get,r.recheck].filter(Boolean))
  results.db={withMeta:calls.filter(r=>r.meta).length}
  for(const k of ['queries','read','written','missing'])results.db[k]=calls.reduce((s,r)=>s+(r.meta?.[k]??0),0)
  return results
}
if(import.meta.main){
  const rows=readFileSync('evidence/serial.ndjson','utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
  rows.forEach((r,i)=>{
    assert.equal(r.i,i+1)
    if(r.result==='verified'){
      assert.ok(r.put.status===200&&r.get.status===200&&r.readback===r.expected&&!r.differences.length)
      assert.ok(r.versionAfter===r.versionAck&&r.versionAck>r.versionBefore)
    }
  })
  console.log(stats(rows))
  for(let i=1;i<=3;i++)console.log(i,stats(rows.filter(r=>r.batch===i)).verified)
}
