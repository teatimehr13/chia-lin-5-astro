// Production previews only. Header timing samples never include instrumentation.
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { order, read, save, serve } from './perf4b-build.mjs'
import paths from '../fixtures/paths.json' with { type:'json' }

const product = paths.products.find(x=>x.code==='70')
const common = {
  home:'/', list:'/products/', detail:product.zh, english:product.en,
  category:paths.categories.find(x=>x.slug==='nervous').zh, news:'/news/', contact:'/contact/',
  missing:'/no-such-page/', invalid:'/no-such-page/invalid/', privacy:'/privacy-policy/',
  story:paths.stories[0].zh, search:'/?s=AC42570100', index:'/index.json', indexEn:'/en/index.json',
  sitemap:'/sitemap.xml', quote:'/api/inquiry/', quoteEn:'/api/inquiry/'
}
const additional = {
  directory:'/api/catalogue.json?lang=zh', saved:'/api/catalogue.json?lang=zh&code=70',
  many:'/api/catalogue.json?lang=zh'+paths.products.slice(0,50).map(p=>'&code='+p.code).join('')
}
const files = { offline:'/offline/', asset:'/mix/catalog.js' }
export const targets = version => ({...common,...(version==='after'?additional:{})})
export const quantile = (values,f=.5) => values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*f)-1]
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const now = () => performance.now()
export async function sample(origin, key, path, probe=false, offline=false) {
  const headers = { 'accept-encoding':'gzip' }
  if (probe) headers['x-lab-probe']='local'
  if (offline) headers['x-lab-offline']='local'
  let message
  if (key.startsWith('quote')) {
    const en = key==='quoteEn'
    message = JSON.stringify({lang:en?'en':'zh',nonce:'local',consent:true,website:'',
      items:[{code:product.code,wpId:en?product.enId:product.id,qty:1}]})
    Object.assign(headers, {origin,'content-type':'application/json','content-length':Buffer.byteLength(message)})
  }
  const start=now()
  const r = await new Promise((accept,reject)=>{
    const req=request(origin+path,{headers,method:message?'POST':'GET',family:4,signal:AbortSignal.timeout(20000)},accept)
    req.on('error',reject)
    req.end(message)
  })
  const elapsed=()=>+(now()-start).toFixed(2)
  const ttfb=elapsed()
  let first
  const chunks=[]
  for await (const chunk of r) { first??=elapsed();chunks.push(chunk) }
  const end=elapsed()
  const raw=Buffer.concat(chunks)
  const encoding=r.headers['content-encoding']||'identity'
  assert.ok(['gzip','identity'].includes(encoding))
  const data=encoding==='gzip'?gunzipSync(raw):raw
  const result={status:r.statusCode,ttfb,first,end,encoding,bytes:raw.length,decoded:data.length}
  if (probe) Object.assign(result,{
    d1:JSON.parse(r.headers['x-lab-d1']||'null'),storage:JSON.parse(r.headers['x-lab-storage']||'null'),
    runtime:r.headers['x-lab-runtime'],retry:r.headers['retry-after'],cache:r.headers['cache-control']
  })
  if (offline) return result
  assert.equal(result.status,['missing','invalid'].includes(key)?404:200,key)
  if (probe && !Object.hasOwn(files,key)) {
    const body = data.toString()
    assert.equal(result.runtime,'worker',key)
    assert.ok(result.d1?.queries>0 && result.d1.read>0 && result.d1.missing===0, key+' '+JSON.stringify(result))
    assert.match(result.cache,/no-store/)
    if (key.startsWith('quote')) {
      const preview = JSON.parse(body)
      assert.equal(preview.success,true)
      assert.equal(preview.data[0].code,product.code)
      result.content = hash(preview)
    } else if (key==='sitemap') {
      result.items=(body.match(/<loc>/g)||[]).length
      assert.ok(result.items>=458)
    } else if (key.startsWith('index')||Object.hasOwn(additional,key)) {
      const rows=JSON.parse(body)
      result.items=rows.length
      result.identities=hash(rows.map(i=>i.code).sort())
      assert.ok(rows.length>=({saved:1,many:50}[key]??175),key)
      if (key==='saved') assert.deepEqual(rows.map(i=>i.code),['70'])
    } else {
      const payload=JSON.parse(body.match(/window\.ChiaWP=(.*?); const edition=/s)?.[1])
      Object.assign(result,{page:payload.page,items:payload.catalog.items.length,categories:payload.catalog.tree.length})
      assert.equal(result.categories,44,key)
      if (key==='detail'||key==='english') assert.ok(payload.catalog.items.some(i=>i.code==='70'))
      if (key==='search') assert.equal(payload.filter.total,1)
    }
  }
  return result
}
function summarize(rows){
  const med = (key,p) => quantile(rows.map(r=>r[key]),p)
  return {n:rows.length,p50:med('ttfb'),p95:med('ttfb',.95),body50:med('first'),body95:med('first',.95),
    end95:med('end',.95),encoding:rows[0].encoding,bytes:med('bytes'),decoded:med('decoded')}
}
async function measure(version) {
  const result = {start:new Date(),build:read('builds')[version].build,paths:targets(version),
    probes:{},warmup:{},timings:{},summary:{},static:{},outages:{},complete:false}
  const checkpoint = () => save('http-'+version,result)
  const server=await serve(version)
  const {origin}=server
  try {
    result.startedServing=new Date()
    result.first=await sample(origin,'home','/',true)
    for(const [key,path] of Object.entries(result.paths)){
      const run = result.probes[key] = []
      for(let i=0;i<3;i++) run.push(await sample(origin,key,path,true))
      console.log(version,key,run[0].status,run[0].d1,run[0].items)
      result.warmup[key]=await sample(origin,key,path)
      result.timings[key]=[]
      checkpoint()
    }
    for (const [key,path] of Object.entries(files)) result.static[key]=await sample(origin,key,path,true)
    for (let i=0;i<20;i++) {
      for (const [key,path] of Object.entries(result.paths)) result.timings[key].push(await sample(origin,key,path))
      if (i%5===4) checkpoint()
    }
    for (const [key,rows] of Object.entries(result.timings)) result.summary[key]=summarize(rows)
    console.table(result.summary)
    for (const [key,path] of Object.entries(common)) {
      // The loopback worker deliberately excludes /api/ and writes from injection.
      if (path.startsWith('/api/')) continue
      const failed=await sample(origin,key,path,true,true)
      const recovered=await sample(origin,key,path,true)
      result.outages[key]={failed,recovered}
      assert.ok(failed.status===503 && failed.retry==='60' && failed.cache?.includes('no-store'),key)
    }
    server.verify()
    result.complete=true
  } finally {
    result.flags=server.flags()
    result.finish=new Date()
    checkpoint()
    await server.close()
  }
}
if (import.meta.main) {
  const selection=process.argv.slice(2)
  for (const version of selection.length?selection:order) {
    assert.ok(order.includes(version))
    await measure(version)
  }
  const [a,b]=order.map(v=>read('http-'+v).probes)
  assert.equal(a.index[0].identities,b.index[0].identities)
  assert.equal(a.quote[0].content,b.quote[0].content)
  assert.equal(a.quoteEn[0].content,b.quoteEn[0].content)
  assert.equal(b.index[0].identities,b.directory[0].identities)
}
