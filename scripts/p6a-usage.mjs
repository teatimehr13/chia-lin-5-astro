// 僅組裝唯讀查詢。呼叫端負責核准目標、POST、逾時、拒絕重導與錯誤處理。
// 不讀取環境變數、憑證或檔案。只傳出各產品所需的單一資源 ID。
const id = /^[0-9a-f]{32}$/i
const resources = {
  scriptName: /^[a-zA-Z0-9_-]{1,255}$/,
  databaseId: /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,
  namespaceId: id,
  bucketName: /^(?:(?:eu|fedramp)_)?[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/,
}
const nodes = {
  workers: ['scriptName','workersInvocationsAdaptive','sum { requests errors subrequests } quantiles { cpuTimeP50 cpuTimeP99 }'],
  outcomes: ['scriptName','workersInvocationsAdaptive','dimensions { status } sum { requests errors }'],
  d1: ['databaseId','d1AnalyticsAdaptiveGroups','sum { readQueries writeQueries rowsRead rowsWritten }'],
  r2: ['bucketName','r2OperationsAdaptiveGroups','dimensions { actionType actionStatus } sum { requests }'],
  r2Storage: ['bucketName','r2StorageAdaptiveGroups','max { objectCount uploadCount payloadSize metadataSize }'],
  kv: ['namespaceId','kvOperationsAdaptiveGroups','dimensions { actionType } sum { requests }'],
  kvStorage: ['namespaceId','kvStorageAdaptiveGroups','max { keyCount byteCount }'],
}
const limit = 256
function check(ok,reason='invalid-response') {
  if (!ok) throw new Error(reason)
}
function seconds(value) {
  check(typeof value==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.000)?Z$/.test(value),'invalid-window')
  const t = Date.parse(value)
  check(Number.isFinite(t) && new Date(t).toISOString()===value.replace(/(?:\.000)?Z$/,'.000Z'),'invalid-window')
  return t
}
function valid(n) {
  return Number.isFinite(n) && n>=0 && n<=Number.MAX_SAFE_INTEGER
}
function fields(obj,keys) {
  return Object.fromEntries(keys.map(k=>{
    check(valid(obj?.[k]))
    return [k,obj[k]]
  }))
}
const safeCodes = new Set(['invalid-response','transport','graphql','empty','possibly-truncated','schema','unknown-unit'])
async function send(transport, query, variables) {
  let result
  try { result = await transport({query,variables}) }
  catch { throw Error('transport') }
  check(result && (result.errors==null || (Array.isArray(result.errors) && !result.errors.length)), 'graphql')
  check(result.data)
  return result.data
}
async function read(scope,transport,key,body=nodes[key][2],dayOnly=false) {
  const [resource,node] = nodes[key]
  const at = dayOnly ? 'date' : 'datetime', type = dayOnly ? 'Date' : 'Time'
  const query = `query P6A_${key}($accountTag: string!, $${resource}: string!, $start: ${type}!, $end: ${type}!) {
    viewer { accounts(filter: {accountTag: $accountTag}) {
      ${node}(limit: ${limit}, filter: {${resource}: $${resource}, ${at}_geq: $start, ${at}_lt: $end}) {
        ${body}
      }
    } }
  }`
  const data = await send(transport,query,{
    accountTag:scope.accountTag,[resource]:scope[resource],
    start:dayOnly ? scope.start.slice(0,10) : scope.start,
    end:dayOnly ? scope.end.slice(0,10) : scope.end,
  })
  const accounts = data.viewer?.accounts
  check(Array.isArray(accounts) && accounts.length===1)
  const rows = accounts[0]?.[node]
  check(Array.isArray(rows))
  check(rows.length>0,'empty')
  check(rows.length<limit,'possibly-truncated')
  if (['r2','kv','outcomes'].includes(key)) return rows
  check(rows.length===1)
  return rows[0]
}
function group(rows,dimensions,metrics) {
  const seen = new Set()
  return rows.map(row=>{
    const item = {}
    for (const k of dimensions) {
      const label = row?.dimensions?.[k]
      check(typeof label==='string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(label))
      item[k] = label
    }
    const key = JSON.stringify(item)
    check(!seen.has(key))
    seen.add(key)
    return {...item,...fields(row.sum,metrics)}
  })
}
// 官方範例只有 P50、P99，沒有聲明單位。以 schema 描述決定能否換算，
// P95 僅在有該欄位時另查。無法辨識單位仍保留原始讀數供人工核對。
function scale(description) {
  if (typeof description!=='string') return null
  const units = []
  if (/\b(?:microseconds?|us)\b|[μµ]s\b/i.test(description)) units.push(.001)
  if (/\b(?:milliseconds?|ms)\b/i.test(description)) units.push(1)
  if (/\b(?:nanoseconds?|ns)\b/i.test(description)) units.push(.000001)
  return units.length===1 ? units[0] : null
}
async function cpu(scope,transport,workers,attempt) {
  const schema = await attempt('cpuSchema',async()=>{
    const meta = await read(scope,transport,'workers','quantiles { __typename cpuTimeP50 }')
    const name = meta?.quantiles?.__typename
    check(typeof name==='string' && /^[A-Za-z_][A-Za-z0-9_]{0,160}$/.test(name),'schema')
    const data = await send(transport,`query P6A_units { __type(name: "${name}") { fields { name description } } }`,{})
    check(Array.isArray(data.__type?.fields),'schema')
    return data.__type.fields
  })
  const get = name=>schema?.find(field=>field?.name===name)
  workers.raw.cpuTimeP95 = await attempt('cpuP95',async()=>{
    check(get('cpuTimeP95'),'schema')
    const row = await read(scope,transport,'workers','sum { requests } quantiles { cpuTimeP50 cpuTimeP95 cpuTimeP99 }')
    const q = fields(row?.quantiles,['cpuTimeP50','cpuTimeP95','cpuTimeP99'])
    check(row.sum?.requests===workers.requests && q.cpuTimeP50===workers.raw.cpuTimeP50 && q.cpuTimeP99===workers.raw.cpuTimeP99)
    check(q.cpuTimeP50<=q.cpuTimeP95 && q.cpuTimeP95<=q.cpuTimeP99)
    return q.cpuTimeP95
  })
  const cpuMs = {}
  for (const p of [50,95,99]) {
    const name = 'cpuTimeP'+p
    cpuMs['p'+p] = workers.raw[name]===null ? null : await attempt(name,()=>{
      const ratio = scale(get(name)?.description)
      check(ratio,'unknown-unit')
      return workers.raw[name]*ratio
    })
  }
  workers.cpuMs = cpuMs
}

// 時間區間 [start,end)，上限 24 小時。缺少資源時跳過，不擴大到全帳戶。
export async function collectUsage(input,transport) {
  const scope = {...input}
  check(typeof transport==='function' && typeof scope.accountTag==='string' && id.test(scope.accountTag),'invalid-input')
  const start = seconds(scope.start), end = seconds(scope.end)
  check(start<end && end-start<=86400000,'invalid-window')
  for (const [key,pattern] of Object.entries(resources)) {
    if (scope[key]!=null) check(typeof scope[key]==='string' && pattern.test(scope[key]),'invalid-resource')
  }
  check(Object.keys(resources).some(k=>scope[k]!=null),'missing-resource')
  const out = {start:scope.start,end:scope.end,adaptive:true,billableTotals:false,
    images:null,startupMs:null,issues:{images:'manual',startupMs:'manual'}}
  async function attempt(key,fn) {
    try { return await fn() }
    catch (e) {
      out.issues[key] = safeCodes.has(e?.message) ? e.message : 'invalid-response'
      return null
    }
  }
  for (const [key,[resource]] of Object.entries(nodes)) {
    if (scope[resource]==null) { out[key] = null; out.issues[key] = 'no-resource'; continue }
    out[key] = await attempt(key,async()=>{
      // KV、D1 的日期版只在完整 UTC 日使用，不能擴大短窗口。
      const dayOnly = start%86400000===0 && end-start===86400000 && ['d1','kv','kvStorage'].includes(key)
      const row = await read(scope,transport,key,undefined,dayOnly)
      switch (key) {
        case 'workers': {
          const raw = fields(row?.quantiles,['cpuTimeP50','cpuTimeP99'])
          check(raw.cpuTimeP50<=raw.cpuTimeP99)
          return {...fields(row.sum,['requests','errors','subrequests']),raw}
        }
        case 'outcomes': return group(row,['status'],['requests','errors'])
        case 'r2': return group(row,['actionType','actionStatus'],['requests'])
        case 'kv': return group(row,['actionType'],['requests'])
        case 'd1': return fields(row?.sum,['readQueries','writeQueries','rowsRead','rowsWritten'])
        case 'r2Storage': return fields(row?.max,['objectCount','uploadCount','payloadSize','metadataSize'])
        case 'kvStorage': return fields(row?.max,['keyCount','byteCount'])
      }
    })
    if (key==='workers' && out.workers) await cpu(scope,transport,out.workers,attempt)
  }
  return out
}

// 僅供已確認單位的逐次樣本，禁止傳入已聚合的百分位數。
export function percentilesMs(values) {
  check(Array.isArray(values) && [...values].every(valid),'invalid-samples')
  const sorted = [...values].sort((a,b)=>a-b)
  const at = p=>sorted[Math.ceil(sorted.length*p/100)-1] ?? null
  return {n:sorted.length,p50:at(50),p95:at(95),p99:at(99)}
}
