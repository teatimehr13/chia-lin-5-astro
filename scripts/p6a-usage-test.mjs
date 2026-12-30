// 離線注入合成回應。沒有 Cloudflare 呼叫或帳戶資料。
import assert from 'node:assert/strict'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {collectUsage,percentilesMs} from './p6a-usage.mjs'

const scope = {accountTag:'a'.repeat(32),scriptName:'synthetic-only',bucketName:'fake-bucket',
  namespaceId:'b'.repeat(32),databaseId:'11111111-1111-1111-1111-111111111111',
  start:'2026-12-29T00:00:00Z',end:'2026-12-30T00:00:00Z'}
const dbOnly = {accountTag:scope.accountTag,databaseId:scope.databaseId,start:scope.start,end:scope.end}
const rows = {
  workersInvocationsAdaptive:[{sum:{requests:41,errors:1,subrequests:33},
    quantiles:{__typename:'SyntheticQuantiles',cpuTimeP50:1250,cpuTimeP95:8300,cpuTimeP99:11000}}],
  d1AnalyticsAdaptiveGroups:[{sum:{readQueries:7,writeQueries:2,rowsRead:118,rowsWritten:11}}],
  r2OperationsAdaptiveGroups:[{dimensions:{actionType:'GetObject',actionStatus:'success'},sum:{requests:19}}],
  r2StorageAdaptiveGroups:[{max:{objectCount:3,uploadCount:0,payloadSize:1024,metadataSize:14}}],
  kvOperationsAdaptiveGroups:[{dimensions:{actionType:'read'},sum:{requests:3}}],
  kvStorageAdaptiveGroups:[{max:{keyCount:12,byteCount:1024}}],
}
const seen = []
function fake({query,variables}) {
  seen.push(query)
  if (query.includes('P6A_units')) {
    assert.deepEqual(variables,{})
    return {data:{__type:{fields:[50,95,99].map(p=>({name:'cpuTimeP'+p,description:'CPU time in microseconds'}))}}}
  }
  const node = Object.keys(rows).find(name=>query.includes(name+'('))
  assert(node)
  const target = {workers:'scriptName',d1:'databaseId',r2:'bucketName',kv:'namespaceId'}[node.match(/^([a-z]+\d?)[A-Z]/)[1]]
  assert.deepEqual(Object.keys(variables).sort(),['accountTag','start','end',target].sort())
  assert.equal(variables[target],scope[target])
  assert.equal(variables.accountTag,scope.accountTag)
  assert(query.includes(target+': $'+target))
  assert(query.includes('accountTag: $accountTag'))
  assert(!query.includes(variables[target]))
  const day = node.startsWith('kv') || node.startsWith('d1')
  assert(query.includes((day?'date':'datetime')+'_lt: $end'))
  assert.equal(variables.start,day?'2026-12-29':scope.start)
  assert.equal(variables.end,day?'2026-12-30':scope.end)
  const group = query.includes('P6A_outcomes') ? [{dimensions:{status:'exceededCpu'},sum:{requests:1,errors:1}}] : rows[node]
  return {errors:null,data:{viewer:{accounts:[{[node]:structuredClone(group)}]}}}
}
const passed = []
async function test(name,fn) {
  await fn()
  passed.push(name)
}
await test('逐一限定資源，區間 CPU 及結果分開，單位換算，彙總無識別',async()=>{
  const result = await collectUsage(scope,fake)
  assert.equal(seen.length,10)
  assert.deepEqual(result.issues,{images:'manual',startupMs:'manual'})
  assert.deepEqual(result.workers.cpuMs,{p50:1.25,p95:8.3,p99:11})
  assert.equal(result.workers.requests,41)
  assert.equal(result.outcomes[0].status,'exceededCpu')
  assert.equal(result.d1.rowsRead,118)
  assert.equal(result.r2[0].actionType,'GetObject')
  assert.equal(result.r2Storage.payloadSize,1024)
  assert.equal(result.kv[0].requests,3)
  assert.equal(result.kvStorage.keyCount,12)
  for (const key of ['accountTag','scriptName','bucketName','databaseId','namespaceId']) assert(!JSON.stringify(result).includes(scope[key]))
})
await test('無 P95 不內插，無單位不換算',async()=>{
  const result = await collectUsage(scope,req=>req.query.includes('P6A_units') ?
    {data:{__type:{fields:[{name:'cpuTimeP50',description:'CPU time'}]}}} : fake(req))
  assert.deepEqual(result.workers.cpuMs,{p50:null,p95:null,p99:null})
  assert.equal(result.workers.raw.cpuTimeP50,1250)
  assert.equal(result.issues.cpuP95,'schema')
  const inconsistent = await collectUsage(scope,req=>{
    const r = fake(req)
    if (req.query.includes('P6A_units')) r.data.__type.fields[0].description='microseconds or milliseconds'
    if (req.query.includes('cpuTimeP95')) r.data.viewer.accounts[0].workersInvocationsAdaptive[0].sum.requests++
    return r
  })
  assert.deepEqual(inconsistent.workers.cpuMs,{p50:null,p95:null,p99:11})
  assert.equal(inconsistent.issues.cpuP95,'invalid-response')
})
await test('短窗口不擴大到整天，省略其他產品不查詢',async()=>{
  let sent = 0
  const result = await collectUsage({...dbOnly,end:'2026-12-29T00:02:00Z'},req=>{
    sent++
    assert(req.query.includes('datetime_lt: $end'))
    assert.equal(req.variables.end,'2026-12-29T00:02:00Z')
    return {data:{viewer:{accounts:[rows]}}}
  })
  assert.equal(sent,1)
  assert.equal(result.workers,null)
  assert.equal(result.d1.rowsWritten,11)
})
await test('禁止錯誤目標、模糊時區、日期溢位、空或過長區間',async()=>{
  let sent = 0
  for (const patch of [{accountTag:''},{scriptName:'bad"query'},{namespaceId:'oops'},{bucketName:'test/id'},
    {databaseId:'bad'},{end:scope.start},{start:'2026-12-28T00:00:00Z'},{end:'2026-12-29T12:00:00+08:00'},
    {start:'2026-02-30T00:00:00Z'},{end:'2026-12-30T00:00:00.123Z'}])
    await assert.rejects(collectUsage({...scope,...patch},()=>sent++))
  assert.equal(sent,0)
})
for (const [name,reason,payload] of [
  ['傳輸錯誤','transport',()=>{throw new Error('SYNTHETIC_PRIVATE')}],
  ['部分資料伴隨 GraphQL 錯誤','graphql',()=>({errors:[{message:'SYNTHETIC_PRIVATE'}],data:{viewer:{accounts:[rows]}}})],
  ['空窗','empty',()=>[]],
  ['多列誤合併','invalid-response',()=>[...rows.d1AnalyticsAdaptiveGroups,...rows.d1AnalyticsAdaptiveGroups]],
  ['可能截斷','possibly-truncated',()=>Array(256).fill({})],
  ['負數','invalid-response',()=>[{sum:{...rows.d1AnalyticsAdaptiveGroups[0].sum,rowsRead:-1}}]],
  ['null 寫列','invalid-response',()=>[{sum:{...rows.d1AnalyticsAdaptiveGroups[0].sum,rowsWritten:null}}]],
  ['多帳戶','invalid-response',()=>({data:{viewer:{accounts:[rows,rows]}}})],
]) await test(name,async()=>{
  const r = await collectUsage(dbOnly,()=>{
    const value = payload()
    return Array.isArray(value) ? {data:{viewer:{accounts:[{d1AnalyticsAdaptiveGroups:value}]}}} : value
  })
  assert.equal(r.issues.d1,reason)
  assert.equal(r.d1,null)
  assert(!JSON.stringify(r).includes('SYNTHETIC_PRIVATE'))
})
await test('逐次樣本採最接近排名，拒絕無效值',()=>{
  assert.deepEqual(percentilesMs([]),{n:0,p50:null,p95:null,p99:null})
  assert.deepEqual(percentilesMs(Array.from({length:100},(_,i)=>100-i)),{n:100,p50:50,p95:95,p99:99})
  for (const bad of [[-1],[NaN],[Infinity],[null],['3'],Array(2)]) assert.throws(()=>percentilesMs(bad))
})
const directory = resolve(import.meta.dirname,'../evidence/6a/d')
mkdirSync(directory,{recursive:true})
const hashes = Object.fromEntries(['p6a-usage.mjs','p6a-usage-test.mjs','p6a-usage-cost.mjs'].map(f=>
  [f,createHash('sha256').update(readFileSync(resolve(import.meta.dirname,f))).digest('hex')]))
const record = {node:process.version,mode:'offline synthetic transport only',liveValidation:null,hashes,passed}
writeFileSync(resolve(directory,'test.json'),JSON.stringify(record,null,2)+'\n')
console.log(JSON.stringify(record))
