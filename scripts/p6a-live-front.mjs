// No anonymous access, mail, external contacts, redirects, public links or login automation.
import {origin,endUser,out} from './p6a-client.mjs'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {percentilesMs} from './p6a-usage.mjs'
const mode=process.argv[2]
const proof={at:new Date(),mode,complete:false,rows:[]}
let action='session'
try{
  assert(['read','forms'].includes(mode)&&process.argv.length===3)
  const {request}=await endUser()
  async function hit(label,path,payload,want=200){
    action=label
    assert(proof.rows.length<24)
    await delay(950)
    const row={label,at:new Date(),verb:payload?'POST':'GET'}
    proof.rows.push(row)
    const t=performance.now()
    const r=await request(path,payload?{method:'POST',headers:{origin,'Sec-Fetch-Site':'same-origin','content-type':'application/json'},body:JSON.stringify(payload)}:{})
    const ms=()=>Math.round((performance.now()-t)*10)/10
    row.ttfb=ms()
    const buf=Buffer.from(await r.arrayBuffer())
    const h=r.headers
    row.ms=ms();row.bytes=buf.length;row.status=r.status
    row.noindex=h.get('x-robots-tag')?.includes('noindex')??false
    row.noStore=h.get('cache-control')?.includes('no-store')??false
    row.cache=['HIT','MISS','DYNAMIC','BYPASS','EXPIRED','REVALIDATED','NONE'].find(k=>h.get('cf-cache-status')===k)??null
    row.pop=h.get('cf-ray')?.match(/-([A-Z]{3})$/)?.[1]??null
    const body=buf.toString('utf8')
    if(r.status>=500)row.edgeError=body.match(/(?:error[: ]*|error code: |cf-error-code[^>]*>)(110[12]|1027|1015|1000)\b/i)?.[1]??null
    console.log(label,r.status,row.ttfb,row.ms)
    assert([want].flat().includes(r.status)&&row.noindex)
    if(payload||label.startsWith('restricted')||label==='unregistered')assert(row.noStore)
    if(label.startsWith('html')){
      row.canonical=/<link[^>]+rel="canonical"/i.test(body)
      row.robots=/<meta[^>]+name="robots"[^>]*noindex/i.test(body)
      row.structured=body.includes('application/ld+json')
      row.language=body.match(/<html\s[^>]*\blang="(en|zh-TW)"/i)?.[1]??'other'
      assert(row.robots&&!body.includes('catalogue_unavailable')&&body.length>1500)
    }
    return body
  }
  const pick=async lang=>{
    const list=JSON.parse(await hit('pick '+lang,'/api/catalogue.json?lang='+lang+'&code=TRIAL-001'))
    assert.equal(list.length,1)
    assert(list[0].code==='TRIAL-001')
    return list[0]
  }
  if(mode==='read'){
    for(const [label,path] of [['home','/'],['listing','/products/'],['search','/products/?q=001'],['detail','/drug/trial-product-001/'],['contact','/contact/'],
      ['home-en','/en/'],['listing-en','/en/products/'],['detail-en','/en/drug/trial-product-001/'],['contact-en','/en/contact-us/']]){
      const body=await hit('html '+label,path)
      if(label.startsWith('detail'))assert(body.includes('TRIAL-001'))
    }
    for(const lang of ['zh','en'])await pick(lang)
    assert((await hit('robots','/robots.txt')).includes('Disallow: /'))
    const site=await hit('site map','/sitemap.xml',null,[200,404])
    if(proof.rows.at(-1).status===200)proof.sitemapPages=(site.match(/<url>/g)??[]).length
    await hit('unregistered','/_emdash/api/auth/me',null,401)
    await hit('restricted setup','/_emdash/api/setup/status',null,403)
    for(const [label,path] of [['home','/'],['listing','/products/'],['detail','/drug/trial-product-001/']])await hit('html warm '+label,path)
    const pages=proof.rows.filter(s=>s.label.startsWith('html'))
    proof.ttfbMs=percentilesMs(pages.map(s=>s.ttfb))
    proof.responseMs=percentilesMs(pages.map(s=>s.ms))
  }else{
    for(const lang of ['zh','en']){
      const {code,productId,wpId,selectionVersion}=await pick(lang)
      for(const kind of ['products','contact']){
        const items=kind==='products'?[{code,productId,wpId,selectionVersion,qty:2}]:[]
        const common={lang,items,consent:true,website:''}
        const preview=JSON.parse(await hit(lang+' '+kind+' preview','/api/inquiry/',{...common,nonce:'local'}))
        assert(preview.success&&preview.data.length===items.length)
        const contact={name:'Synthetic',email:kind+'@example.invalid',company:'Test',phone:'00000000',message:'Trial'}
        const payload={...common,kind,contact,token:'local-test'}
        const deliver=async title=>JSON.parse(await hit(lang+' '+kind+' '+title,'/api/inquiry-send/',payload))
        const sent=await deliver('simulation')
        assert(sent.success&&sent.mock&&sent.code==='accepted'&&sent.receipt)
        if(lang==='zh'&&kind==='products'){
          const again=await deliver('replay')
          assert(again.success&&again.mock&&again.receipt===sent.receipt)
          proof.sameReceipt=true
        }
      }
    }
    proof.simulated=4
  }
  proof.complete=true
}catch(e){proof.failedAt=action;proof.source=e.stack?.match(/p6a-live-front\.mjs:\d+/)?.[0]??'client';process.exitCode=1}
finally{
  if(['read','forms'].includes(mode)){
    proof.finished=new Date()
    const file='live-'+mode+'-'+Date.now()+'.json'
    writeFileSync(join(out,file),JSON.stringify(proof,null,2)+'\n',{flag:'wx'})
    console.log(file,proof.complete,proof.failedAt??'',proof.ttfbMs??'')
  }
}
