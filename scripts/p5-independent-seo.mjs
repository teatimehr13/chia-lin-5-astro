// The exact simulated release package, no network. Compare all pages against
// the completed frontend baseline. Record only counts and version fingerprints.
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {DatabaseSync,backup} from 'node:sqlite'
import {parse} from 'parse5'
import fs from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {makeFour} from './four-lab.mjs'
import {databaseFile} from './d1-install.mjs'
import {recheck} from './p5-cloud-check.mjs'
import {root} from './runtime.mjs'
import {hash} from './d1-independent.mjs'
const read=f=>JSON.parse(fs.readFileSync(f))
const ev=resolve(root,'evidence/5')
const info=read(resolve(ev,'cloud-index.json'))
const control=read(resolve(ev,'front/seo.json'))
assert(info.phase==='release'&&!info.deployAuthorized&&control.complete)
const {id}=info
const current=recheck(root,id)
const bundle=resolve(root,'.local',id)
const {origin,manifest}=read(resolve(bundle,'manifest.json'))
assert.equal(origin,'https://chia-lin-test.example.org')
const dir=resolve(bundle,'prebuilt/.cloudflare/output/v1')
const conf=read(resolve(dir,'workers/default/worker.config.json'))
assert.equal(conf.name,'chia-lin-prod-dry')
const prefix='workers/default/bundle/'
const entry=prefix+conf.manifest.mainModule
const modules=[entry,...Object.keys(manifest).filter(f=>f.startsWith(prefix)&&f!==entry)].map(f=>({type:'ESModule',path:resolve(dir,f)}))
const port=4787,p=makeFour('independent',port)
const file=resolve(ev,'independent-seo-'+p.id+'.json')
const report={started:new Date(),lab:p.id,port,artifact:id,...current,compared:hash(control),status:{},failures:[],outside:0,indexable:0,missing:0,peerLinks:0,complete:false}
const save=()=>fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n')
const db=databaseFile(p)
const mock=resolve(db,'..','88bf68ae7c160547e76fc32dcd8596e6c3a1b1d721f9de44da87338a696c7b7e.sqlite')
assert(!fs.existsSync(mock))
const source=new DatabaseSync(db,{readOnly:true})
try{await backup(source,mock)}finally{source.close()}
const deny=()=>{report.outside++;return new Response(null,{status:403})}
const mf=new Miniflare(convertV4MiniflareOptions({
 host:'127.0.0.1',port,cf:false,telemetry:{enabled:false},resourcePersistencePath:resolve(p.dir,'.local/db',p.id,'v3'),
 workers:[{name:'gate',modules:true,serviceBindings:{SITE:'site'},outboundService:deny,
  script:"export default {fetch(r,e){const req=new Request(r);req.headers.set('Host',new URL(r.url).host);return e.SITE.fetch(req)}}"},
  {name:'site',modulesRoot:resolve(dir,prefix),modules,compatibilityDate:conf.compatibilityDate,compatibilityFlags:conf.compatibilityFlags,
  d1Databases:{DB:'chia-lin-local-site-db-1229'},r2Buckets:{MEDIA:'chia-lin-local-site-media-1229'},kvNamespaces:{SESSION:'local-seo'},outboundService:deny}]
}))
const get=async path=>{
  const url=new URL(path,origin)
  assert.equal(url.origin,origin)
  return mf.dispatchFetch(url.href,{redirect:'manual'})
}
const convert=href=>href?.replace(/^http:\/\/localhost:4736/,origin)
try{
  const xml=await get('/sitemap.xml')
  assert.equal(xml.status,200)
  const sitemap=new Set([...(await xml.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1].replaceAll('&amp;','&')))
  assert.equal(sitemap.size,466)
  const left=new Set(sitemap)
  const seen=new Map()
  const queue=control.pages.map((row,idx)=>({row,idx}))
  async function work(){
    while(queue.length){
      const {row,idx}=queue.shift()
      const r=await get(row.path)
      const html=await r.text()
      const check=(ok,key)=>{if(!ok)report.failures.push({idx,key})}
      report.status[r.status]=(report.status[r.status]||0)+1
      check(r.status===row.status,'status')
      check(r.headers.get('cache-control')?.includes('no-store'),'cache')
      const nodes=parse(html.slice(0,html.indexOf('</head>')+7)).childNodes.find(n=>n.tagName==='html')?.childNodes.find(n=>n.tagName==='head')?.childNodes||[]
      const attrs=nodes.filter(n=>n.attrs).map(n=>Object.fromEntries(n.attrs.map(x=>[x.name,x.value])))
      const robots=attrs.find(n=>n.name==='robots')?.content||''
      const canonical=attrs.filter(n=>n.rel==='canonical').map(n=>n.href)
      const lang=Object.fromEntries(attrs.filter(n=>n.hreflang).map(n=>[n.hreflang,n.href]))
      const indexable=robots.startsWith('index,')&&!r.headers.get('x-robots-tag')?.includes('noindex')
      const full=new URL(row.path,origin).href
      if(sitemap.has(full)){
        left.delete(full)
        seen.set(full,lang)
        check(indexable,'index')
        if(indexable)report.indexable++
      }
      if(row.status===404){
        check(!indexable&&!canonical.length&&!Object.keys(lang).length,'missing')
        report.missing++
      } else {
        check(canonical.length===1&&canonical[0]===convert(row.canonical),'canonical')
        check(attrs.some(n=>n.property==='og:url'&&n.content===canonical[0]),'og:url')
        const actual=Object.entries(lang).sort()
        check(hash(actual)===hash(Object.entries(row.alternate).map(([key,value])=>[key,convert(value)]).sort()),'language')
        if(/[?&](?:s|q)=/.test(row.path))check(!indexable,'query')
        const products=[...html.matchAll(/<article data-code="([^"]+)"/g)].map(m=>m[1])
        const stories=[...html.matchAll(/class="nr-story" data-item="([^"]+)"/g)].map(m=>m[1])
        check(hash(products)===hash(row.products)&&hash(stories)===hash(row.stories),'codes')
      }
      if(idx%50===0)save()
    }
  }
  await Promise.all([work(),work()])
  report.missingFromBaseline=left.size
  for(const [url,lang] of seen){
    const en=new URL(url).pathname.startsWith('/en/')
    const key=en?'zh-TW':'en',back=en?'en':'zh-TW'
    if(lang[key]){
      assert.equal(seen.get(lang[key])?.[back],url)
      report.peerLinks++
    }
  }
  assert.equal(left.size,0)
  assert.equal(report.outside,0)
  assert.deepEqual(report.failures,[])
  report.complete=true
}finally{
  await mf.dispose()
  report.end=new Date()
  save()
  console.log(p.id,report.complete,report.status,report.indexable,report.failures.length)
}
