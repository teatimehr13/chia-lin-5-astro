// Local sequential HTTP observations. No credentials or sends, private DB copy.
import {lab,astro,digest} from './runtime.mjs'
import {cloneState} from './load-lab.mjs'
import {session} from './local.mjs'
import {importSite} from './site-cms.mjs'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const paths=JSON.parse(readFileSync('src/site/paths.json'))
const slug=paths.products.find(p=>p.code==='70')
const samples={home:'/',products:'/products/',product:slug.zh,en:slug.en,category:paths.categories.find(c=>c.slug==='nervous').zh,news:'/news/',contact:'/contact/'}
const project=lab('full')
const result={started:new Date(),build:'',samples,urls:{wp:'http://127.0.0.1:53570',site:'http://localhost:4602'},timings:[],summary:{},probes:{},outages:[],complete:false}
const output=()=>writeFileSync('evidence/performance.json',JSON.stringify(result,null,2))
cloneState(project)
const dev=await astro(project,'dev',4624)
try{
 const api=await session({origin:'http://localhost:4624'})
 await importSite(api)
 await api('/auth/logout','POST',{})
}finally{await dev.close()}
result.build=await astro(project,'build')
const server=await astro(project,'preview',4602)
const stats=rows=>{
 const t=rows.map(r=>r.ttfb).sort((a,b)=>a-b)
 return {n:t.length,p50:t[Math.ceil(.5*t.length)-1],p95:t[Math.ceil(.95*t.length)-1],html:rows.at(-1).size}
}
async function run(which,path,probe=false,offline=false){
 const start=performance.now()
 const headers=probe?{'x-lab-probe':'local',...(offline?{'x-lab-offline':'local'}:{})}:{}
 const response=await fetch(result.urls[which]+path,{redirect:'manual',headers,signal:AbortSignal.timeout(15000)})
 const ttfb=+(performance.now()-start).toFixed(1)
 const body=await response.text()
 const meta=k=>response.headers.get(k)
 return {ttfb,size:Buffer.byteLength(body),status:response.status,heading:body.match(/<title>(.*?)<\/title>/)?.[1],
   d1:JSON.parse(meta('x-lab-d1')||'null'),worker:meta('x-lab-runtime'),storage:JSON.parse(meta('x-lab-storage')||'null'),
   retry:meta('retry-after'),cache:meta('cache-control'),sitemap:path==='/sitemap.xml'?body.split('<loc>').length-1:undefined}
}
try{
 result.startServing=new Date()
 for(const [label,path] of Object.entries({...samples,index:'/index.json',xml:'/sitemap.xml',missing:'/no-such-page/',offline:'/offline/',js:'/mix/catalog.js'})){
   const row=result.probes[label]=await run('site',path,true)
   console.log(label,row.status,row.d1?.queries,row.d1?.read)
   output()
   assert.equal(row.status,label==='missing'?404:200,label)
   if(label==='xml')assert.equal(row.sitemap,458)
 }
 for(const [label,path] of Object.entries(samples)){
   // Measure normal, uninstrumented successful requests, excluding the first warm up.
   for(let i=-1;i<20;i++)for(const which of (i%2?['site','wp']:['wp','site'])){
     const row=await run(which,path)
     result.timings.push({label,which,i,...row})
     if(row.status!==200)throw Error(which+' '+label+' '+row.status)
   }
   const summarize=which=>stats(result.timings.filter(r=>r.i>=0&&r.which===which&&r.label===label))
   result.summary[label]={site:summarize('site'),wp:summarize('wp')}
   output()
 }
 for(const path of ['/','/products/',slug.en,'/contact/','/sitemap.xml','/index.json']){
   const row=await run('site',path,true,true)
   const next=await run('site',path)
   result.outages.push({path,...row,recovered:next.status})
   output()
   assert.ok(row.status===503&&row.cache?.includes('no-store')&&row.retry==='60'&&next.status===200,path)
 }
 result.unchanged=digest(project.dir)===result.build
 result.complete=true
 console.table(result.summary)
}finally{
 result.finished=new Date()
 output()
 await server.close()
}
