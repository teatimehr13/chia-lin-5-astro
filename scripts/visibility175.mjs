import {lab,astro} from './runtime.mjs'
import {cloneState} from './load-lab.mjs'
import {base,session} from './local.mjs'
import {importSite} from './site-cms.mjs'
import {writeFileSync,readFileSync} from 'node:fs'
import {performance} from 'node:perf_hooks'
import assert from 'node:assert/strict'

const project=lab('full')
cloneState(project)
const origin='http://localhost:4624'
const report={started:new Date(),state:project.id,events:[],stages:[],complete:false}
const server=await astro(project,'dev',4624)
let api
try{
  api=await session({origin})
  await importSite(api)
  const original=JSON.parse(readFileSync('src/site/paths.json')).products.find(p=>p.code==='70')
  const products=(await api(base+'?q=AC42570100')).items
  const entry=products.find(p=>p.slug==='product-70')
  const category=(await api('/content/product_categories?limit=100')).items.find(r=>r.slug==='otc')
  const path=base+'/'+entry.id
  const marker='LocalCatalogDraft175'
  const oldZh=entry.data.title_zh
  const oldEn=entry.data.title_en
  const url='/products/product-70/'
  const write=async (action,data,refs)=>{
    const {_rev}=await api(path)
    const start=performance.now()
    if(action==='save')await api(path,'PUT',{_rev,data,references:refs})
    else await api(path+'/'+action,'POST',{_rev})
    report.events.push({action,elapsed:Math.round(performance.now()-start),status:api.trace.at(-1).status,finished:new Date()})
  }
  async function stage(name,{changed=false,en=true,live=true}={}){
    const result={name,checks:[]}
    report.stages.push(result)
    const read=async (key,expected=200)=>{
      const t=performance.now()
      const r=await fetch(origin+key,{redirect:'manual'})
      const s=await r.text()
      result.checks.push({key,status:r.status,ms:Math.round(performance.now()-t)})
      assert.equal(r.status,expected,name+key)
      if(!live||!changed)assert.ok(!s.includes(marker),name+key)
      return s
    }
    // No retries, caches, DB reads, or waits between write acknowledgement
    // and the first anonymous GET.
    const front=await read('/products/?size=12')
    assert.equal(front.includes('data-code="70"'),live&&changed)
    for(const prefix of ['','/en']){
      const allowed=live&&(!prefix||en)
      const idx=JSON.parse(await read(prefix+'/index.json'))
      const hit=idx.find(row=>row.slug==='product-70')
      assert.equal(idx.length,allowed?175:174)
      assert.equal(!!hit,allowed)
      if(allowed){
        assert.equal(hit.title,changed?marker+(prefix?' EN':' ZH'):(prefix?oldEn:oldZh))
        assert.deepEqual(hit.categories.map(c=>c.slug),changed?['otc']:['nervous','antidepressants'])
      }
      const detail=await read(prefix+url,allowed?200:404)
      const livePath=prefix?original.en:original.zh
      const canonical=await read(livePath,allowed?200:404)
      if(allowed)assert.ok(canonical.includes(livePath))
      if(allowed) assert.ok(detail.includes('<h1>'+hit.title+'</h1>'))
      assert.equal((await read(prefix+'/search/?q=AC42570100')).includes('data-code="70"'),allowed)
      assert.equal((await read(prefix+'/categories/nervous/?size=48')).includes('data-code="70"'),allowed&&!changed)
      assert.equal((await read(prefix+'/categories/otc/?size=48')).includes('data-code="70"'),allowed&&changed)
    }
    const map=await read('/sitemap.xml')
    assert.equal(map.includes('4601'+original.zh+'</loc>'),live)
    assert.equal(map.includes('4601'+original.en+'</loc>'),live&&en)
    result.ok=true
    console.log(name,result.checks[0].ms)
  }
  const values={title_zh:marker+' ZH',title_en:marker+' EN',rank:0,seo_title_en:marker}
  const links={categories:[category.id]}
  await stage('initial')
  await write('save',values,links)
  await stage('draft')
  report.previews=[]
  for(const prefix of ['','/en']){
    const result=await api(path+'/preview-url','POST',{expiresIn:'2m',...(prefix?{pathPattern:prefix+url}:{})})
    const signed=new URL(result.url,origin)
    assert.ok([origin,'http://localhost:4601'].includes(signed.origin)&&signed.search)
    const response=await fetch(origin+signed.pathname+signed.search)
    const body=await response.text()
    const correct=body.includes('<h1>'+marker+(prefix?' EN':' ZH')+'</h1>')
    report.previews.push({prefix,status:response.status,correct,private:response.headers.get('cache-control')?.includes('no-store')})
    assert.ok(correct && response.status===200 && report.previews.at(-1).private)
  }
  await write('discard-draft')
  await stage('discard')
  await write('save',values,links)
  await write('publish')
  await stage('jointPublish',{changed:true})
  await write('save',{english_enabled:false})
  await stage('disableDraft',{changed:true})
  await write('publish')
  await stage('disabled',{changed:true,en:false})
  await write('save',{english_enabled:true})
  await write('publish')
  await stage('enabled',{changed:true})
  await write('unpublish')
  await stage('unpublished',{live:false})
  report.complete=true
}finally{
  if(api)await api('/auth/logout','POST',{}).catch(()=>{})
  report.flags=server.flags()
  await server.close()
  report.finished=new Date()
  writeFileSync('evidence/visibility175.json',JSON.stringify(report,null,2))
}
