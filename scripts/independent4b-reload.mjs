import {localBrowser} from './browser.mjs'
import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
const origin='http://localhost:4799'
const {browser,context,page}=await localBrowser(origin)
const report={start:new Date(),errors:[],nonReads:[],queries:[]}
const folder='evidence/4b/independent/'
mkdirSync(folder,{recursive:true})
try{
  page.setDefaultTimeout(30000)
  await context.route('**/*',route=>{
    if(['GET','HEAD'].includes(route.request().method()))return route.fallback()
    const req=route.request()
    if(req.method()==='POST'&&req.url()===origin+'/api/catalogue.json'){
      const body=req.postDataJSON()
      assert.deepEqual(Object.keys(body).sort(),['codes','lang'])
      assert.equal(body.lang,'zh')
      assert.ok(body.codes.length===12||body.codes.length===11)
      return route.fallback()
    }
    report.nonReads.push(new URL(route.request().url()).pathname)
    return route.abort()
  })
  page.on('response',r=>{
    const url=new URL(r.url())
    if(url.pathname==='/api/catalogue.json')report.queries.push({codes:r.request().postDataJSON().codes,status:r.status(),method:r.request().method(),query:url.search})
    if(r.status()>=400)report.errors.push([url.pathname,r.status()])
  })
  page.on('console',m=>{if(m.type()==='error')report.errors.push(m.text().split('?')[0].slice(0,90))})
  page.on('pageerror',e=>report.errors.push(e.message.split('?')[0].slice(0,90)))
  const codes=(await (await fetch(origin+'/index.json',{redirect:'error'})).json()).slice(0,12).map(p=>p.code)
  const ready=page.locator('#request [type=submit]:enabled')
  const rows=page.locator('#iq-rows li')
  await page.goto('/contact/?items='+codes.map(encodeURIComponent).join(','))
  await ready.waitFor()
  report.codeOnly=await rows.count()
  assert.equal(report.codeOnly,0)
  await page.getByText(/無法核對原選品項/).first().waitFor()
  const cards=await (await fetch(origin+'/api/catalogue.json?lang=zh')).json()
  const selection=codes.map(code=>{
    const item=cards.find(c=>c.code===code)
    return [code,1,item.productId,item.selectionVersion].join(':')
  }).join(',')
  await page.goto('/products/')
  await page.goto('/contact/#clq='+selection)
  await ready.waitFor()
  assert.equal(new URL(page.url()).hash,'')
  report.before=await rows.count()
  assert.equal(report.before,12)
  await page.locator('#iq-expand').click()
  await rows.nth(6).locator('[data-drop]').click()
  report.removed=codes[6]
  assert.equal(await rows.count(),11)
  await page.locator('#iq-expand').click()
  await page.route(origin+'/api/catalogue.json',async route=>{
    await new Promise(resolve=>setTimeout(resolve,1250))
    await route.fallback()
  })
  await page.reload()
  report.load={rows:await rows.count(),disabled:await page.locator('#request [type=submit]').isDisabled()}
  await ready.waitFor()
  report.ready={rows:await rows.count(),visible:await page.locator('#iq-rows li:visible').count()}
  assert.ok(report.queries.every(r=>r.method==='POST'&&r.query===''&&r.status===200))
  assert.equal(report.load.disabled,true)
  assert.deepEqual(report.ready,{rows:11,visible:3})
  assert.deepEqual(report.queries.at(-1).codes,codes.filter(c=>c!==report.removed))
  assert.equal(report.nonReads.length,0)
  assert.equal(report.errors.length,0)
  report.complete=true
}finally{
  await browser.close()
  report.end=new Date()
  writeFileSync(folder+'reload.json',JSON.stringify(report,null,2))
  console.log(report)
}
