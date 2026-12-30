// Same worker, same DB snapshot, same HTML. Compare the original collection +
// per-card resolver with the lightweight directory + page + batched references.
import {astro,lab,digest} from './runtime.mjs'
import {cloneState} from './load-lab.mjs'
import {writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {localBrowser,screenshot} from './browser.mjs'
import items from '../fixtures/full/products.json' with {type:'json'}
const project=lab('metrics')
const origin='http://localhost:4619'
const quick=process.argv.includes('--quick')
const out=quick?'evidence/bench-pilot.json':'evidence/bench.json'
const doc={started:new Date(),id:project.id,quick,rows:[],outage:[],extra:[],groups:[],summary:[]}
const save=()=>writeFileSync(out,JSON.stringify(doc,null,2))
cloneState(project)
doc.hash=await astro(project,'build')
const server=await astro(project,'preview',4619)
const control={'x-lab-probe':'local'}
const hash=s=>createHash('sha256').update(s).digest('hex')
const quant=(a,p)=>a.slice().sort((x,y)=>x-y)[Math.ceil(a.length*p)-1]
const round=x=>Math.round(100*x)/100
async function get(path,headers={}){
  const begin=performance.now()
  const res=await fetch(origin+path,{redirect:'manual',headers:{...control,...headers},signal:AbortSignal.timeout(45000)})
  const reader=res.body.getReader()
  const first=await reader.read()
  const ttfb=performance.now()-begin
  const chunks=[first.value||Buffer.alloc(0)]
  for(;;){
    const v=await reader.read()
    if(v.done)break
    chunks.push(v.value)
  }
  const total=performance.now()-begin
  const body=Buffer.concat(chunks).toString()
  const main=body.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)?.[1]??body
  return {body,meta:{path,status:res.status,ttfb:round(ttfb),ms:round(total),hash:hash(main),
    runtime:res.headers.get('x-lab-runtime'),db:JSON.parse(res.headers.get('x-lab-d1')||'null'),
    retry:res.headers.get('retry-after'),cache:res.headers.get('cache-control')}}
}
const sizes=[12,24,48],strategies=['legacy','batch']
const ref={}
async function one(size,method,level,iteration){
  const url='/products/?size='+size
  const {body,meta}=await get(url,{'x-lab-reference':method})
  const codes=[...body.matchAll(/<li data-code="([^"]+)"/g)].map(x=>x[1])
  const expected=items.slice(0,size).map(x=>x.data.code)
  const correct=meta.status===200&&JSON.stringify(codes)===JSON.stringify(expected)
  if(correct) ref[size]??=meta.hash
  const row={size,method,level,iteration,...meta,correct,identical:correct&&meta.hash===ref[size]}
  doc.rows.push(row)
  if(level===0)console.log(size,method,row.status,row.db?.queries,row.db?.read,row.ttfb,row.correct,row.identical)
}
async function phase(level,count){
  for(let i=0;i<count;i++){
    for(const size of (i%2?sizes.toReversed():sizes)){
      for(const method of (i%2?strategies.toReversed():strategies)){
        const start=performance.now()
        await Promise.all(Array.from({length:level||1},()=>one(size,method,level,i)))
        doc.groups.push({level,iteration:i,size,method,ms:round(performance.now()-start)})
      }
    }
    save()
    if(i%4===3)console.log('streams',level,'rounds',i+1)
  }
}
function summarize(){
  for(const level of [1,3])for(const size of sizes)for(const method of strategies){
    const member=r=>r.level===level&&r.size===size&&r.method===method
    const rows=doc.rows.filter(member)
    const good=rows.filter(r=>r.correct&&r.identical&&r.db?.missing===0)
    const group=doc.groups.filter(member)
    if(!rows.length)continue
    const values=k=>good.map(r=>r[k])
    const unique=k=>Array.from(new Set(good.map(r=>r.db[k]))).sort((a,b)=>a-b)
    doc.summary.push({level,size,method,n:rows.length,verified:good.length,
      queries:unique('queries'),read:unique('read'),written:unique('written'),
      ttfb50:quant(values('ttfb'),.5),ttfb95:quant(values('ttfb'),.95),
      total95:quant(values('ms'),.95),rps:round(1000*good.length/group.reduce((s,g)=>s+g.ms,0))})
  }
}
try{
  await phase(0,1)
  assert.ok(doc.rows.every(r=>r.correct&&r.identical&&r.db?.missing===0),'Warmup output must match')
  await phase(1,quick?2:20)
  await phase(3,quick?1:8)
  summarize()
  for(const path of ['/','/en/','/products/?page=8','/products/product-70/','/en/products/','/categories/otc/','/search/?q=AC42570100','/index.json','/en/index.json','/sitemap.xml','/products/not-a-real-item/']){
    const {meta}=await get(path)
    doc.extra.push(meta)
    assert.equal(meta.status,path.includes('not-a-real-item')?404:200)
  }
  for(const path of ['/','/products/','/products/product-70/','/en/products/product-70/','/categories/otc/','/search/?q=70','/index.json','/sitemap.xml']){
    const {meta,body}=await get(path,{'x-lab-offline':'local'})
    const recovered=await get(path)
    const html=!path.endsWith('json')&&!path.endsWith('xml')
    const passed=path==='/'?meta.status===200&&!meta.runtime:meta.status===503&&meta.retry==='60'&&meta.cache?.includes('no-store')&&
      (!html||body.includes(path.startsWith('/en/')?'Catalogue temporarily unavailable':'暫時無法讀取商品型錄'))&&!/AC42570100|D1_ERROR|SELECT |Error:/.test(body)
    doc.outage.push({...meta,recovered:recovered.meta.status,passed:passed&&recovered.meta.status===200})
  }
  if(!quick){
    const {browser,page}=await localBrowser(origin)
    try{
      await page.setExtraHTTPHeaders({...control,'x-lab-offline':'local'})
      const status=(await page.goto('/products/product-70/')).status()
      await screenshot(page,'outage')
      await page.setExtraHTTPHeaders({})
      const recovered=(await page.reload()).status()
      doc.browser={status,recovered,showsCode:(await page.locator('body').innerText()).includes('AC42570100')}
    }finally{await browser.close()}
  }
  doc.sameBuild=doc.hash===digest(project.dir)
  doc.complete=doc.sameBuild && doc.rows.every(r=>r.correct&&r.identical&&r.db?.missing===0) && doc.outage.every(r=>r.passed)
  console.log('responses',doc.rows.length,'isolated outages',doc.outage.map(o=>o.status),'complete',doc.complete)
  assert.equal(doc.complete,true)
}finally{
  doc.flags=server.flags()
  await server.close()
  doc.finished=new Date()
  save()
}
