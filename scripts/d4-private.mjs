// Local browser only. No externally submitted forms or actual customer identifiers.
import {startFour} from './four-lab.mjs'
import {localBrowser} from './browser.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const {server,api,origin,project}=await startFour('privacy',4649)
const report={utc:new Date(),id:project.id,ok:false,checks:[],requests:[]}
const log=(name,value)=>{report.checks.push({name,value}); console.log(name,value)}
let browser
try{
  const client=await localBrowser(origin)
  browser=client.browser
  const {page}=client
  const sessionOff=()=>{Object.defineProperty(window,'sessionStorage',{get(){throw new Error('disabled')}})}
  await page.addInitScript(sessionOff)
  const external=[]
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url())
    if(url.origin!==origin){external.push(url.origin);return route.abort()}
    if(req.method()==='GET'||req.method()==='HEAD'){
      if(url.searchParams.has('item_versions')||url.searchParams.has('items')||url.searchParams.has('item_ids'))external.push('query selection')
      return route.continue()
    }
    if(req.method()==='POST' && url.href===origin+'/api/catalogue.json'){
      const body=req.postDataJSON()
      assert.deepEqual(Object.keys(body).sort(),['codes','lang'])
      assert(!req.headers().referer)
      report.requests.push({path:url.pathname,bodyBytes:req.postDataBuffer().length,count:body.codes.length})
      return route.continue()
    }
    external.push('unexpected request')
    return route.abort()
  })
  const res=await fetch(origin+'/api/catalogue.json?lang=zh')
  const all=await res.json()
  const fragment=all.filter(p=>!p.noAlternate).slice(0,50).map(p=>[p.code,9999,p.productId,p.selectionVersion].join(':')).join(',')
  await page.goto(origin+'/contact/#clq='+fragment)
  await page.locator('#request [type=submit]:enabled').waitFor()
  const n=await page.locator('#iq-rows [data-qty]').count()
  assert.equal(n,50)
  assert.equal(new URL(page.url()).hash,'')
  assert.equal(report.requests.at(-1).count,50)
  log('50 selected, no tab storage, no product query string',{n,fragment:fragment.length})
  await page.locator('#mast a.lang').click()
  await page.waitForURL('**/en/contact-us/')
  await page.locator('#request [type=submit]:enabled').waitFor()
  assert.equal(await page.locator('#iq-rows [data-qty]').count(),50)
  assert.equal(await page.locator('#iq-rows [data-qty]').last().inputValue(),'9999')
  assert.equal(report.requests.at(-1).count,50)
  assert.deepEqual(external,[])
  log('English transfer restored all quantities, no requests to other origins',true)
  const valid={lang:'zh',codes:all.slice(0,50).map(p=>p.code)}
  const statuses=[]
  for(const [body,from,wanted] of [[valid,origin,200],[{...valid,name:'field'},origin,400],
    [{...valid,codes:[...valid.codes,all[50].code]},origin,400],[{...valid,codes:['a','A']},origin,400],
    [{...valid,codes:['x'.repeat(97)]},origin,400],[valid,'https://example.invalid',403],[{...valid,other:'x'.repeat(17000)},origin,413]]){
    const response=await fetch(origin+'/api/catalogue.json',{method:'POST',body:JSON.stringify(body),headers:{origin:from,'content-type':'application/json'}})
    assert.equal(response.status,wanted)
    assert.match(response.headers.get('cache-control'),/no-store/)
    if(wanted===200)assert.equal((await response.json()).length,50)
    statuses.push(response.status)
  }
  log('lookup limits, fields, origin and byte cap',statuses)
  report.ok=true
} finally{
  await browser?.close()
  await api('/auth/logout','POST',{}).catch(()=>{})
  await server.close()
  report.end=new Date()
  fs.writeFileSync('evidence/4d/privacy-'+project.id+'.json',JSON.stringify(report,null,2))
}
