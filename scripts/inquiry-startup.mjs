import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {localBrowser} from './browser.mjs'
import {startFour} from './four-lab.mjs'

// Exercise real SSR controls while the script or selection request is in flight.
const {server,origin,project}=await startFour('ui',4717)
const folder='.local/A13-startup/'+project.id
mkdirSync(folder,{recursive:true})
console.log(folder)
try {
  const {browser}=await localBrowser(origin)
  const problems=[]
  async function check(width,lang,mode) {
    const tag=[width,lang,mode].join('-')
    const mobile=width<600
    const context=await browser.newContext({baseURL:origin,viewport:{width,height:mobile?844:960},
      isMobile:mobile,hasTouch:mobile,locale:'zh-TW',reducedMotion:'reduce'})
    const page=await context.newPage()
    page.on('pageerror',e=>problems.push(e.message))
    const click=control=>mobile?control.tap():control.click()
    const pick=page.locator('.product-actions [data-pick]')
    const carry=page.locator('#carry')
    const storage=()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem('chia-lin.preview.inquiry.v2')||'[]').map(row=>row.slice(0,2)))
    const gate=Promise.withResolvers()
    const request=Promise.withResolvers()
    const endpoint=mode==='boot'?'/mix/boot.js':'/api/catalogue.json'
    let delayed=false
    await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url())
      const lookup=req.method()==='POST' && url.pathname==='/api/catalogue.json'
      if(url.origin!==origin || !(req.method()==='GET'||lookup)) {
        problems.push(req.method()+' '+url.pathname)
        return route.abort()
      }
      if(delayed && url.pathname===endpoint && (lookup||mode==='boot')) {
        delayed=false
        request.resolve()
        await gate.promise
      }
      return route.continue()
    })
    try {
      const prefix=lang==='en'?'/en':''
      const cards=await (await fetch(origin+'/api/catalogue.json?lang='+lang)).json()
      const title=cards.find(p=>p.code==='155').title
      await page.goto(prefix+'/products/')
      await page.locator('#query').fill(title)
      await click(page.locator('[data-code="155"] [data-pick]'))
      assert.deepEqual(await storage(),[['155',1]])
      delayed=true
      const navigation=click(page.locator('[data-code="220"] a'))
      await Promise.race([request.promise,delay(25000,null,{ref:false}).then(()=>assert.fail('No delayed request'))])
      if(mode==='loaded') {
        gate.resolve()
        await page.locator('.product-actions button[aria-label]').waitFor()
      }
      if(mode==='return')await click(page.locator('a[data-return]'))
      else {
        await click(pick)
        if(mode==='repeat')await click(pick)
        if(mode==='switch')await click(page.locator('#mast a.lang'))
        else if(mode!=='boot')await click(carry)
      }
      if(mode!=='loaded') {
        assert.equal(await page.evaluate(()=>!!window.ChiaCatalog),false)
        await delay(500)
      }
      gate.resolve()
      await navigation
      if(mode==='return') {
        await page.waitForURL(url=>url.pathname===prefix+'/products/'&&url.searchParams.get('q')===title)
        await page.waitForFunction(()=>document.activeElement?.dataset.product==='220')
        assert.deepEqual(await storage(),[['155',1]])
      } else {
        if(mode==='switch')await page.waitForURL(url=>url.pathname.startsWith('/en/drug/'))
        await page.locator('.product-actions button[aria-pressed=true]').waitFor()
        if(mode==='boot'||mode==='switch')await click(carry)
        await page.locator('#quote-preview').waitFor()
        assert.equal(await page.locator('#carry b').textContent(),'2')
        assert.equal(await page.locator('#quote-preview li').count(),2)
        assert.deepEqual(await storage(),[['155',1],['220',1]])
        await page.waitForFunction(()=>[...document.querySelectorAll('#quote-preview li img')].every(i=>i.complete&&i.naturalWidth))
      }
      await page.screenshot({path:folder+'/'+tag+'.png'})
      console.log(tag,'OK')
    } catch(e) {
      await page.screenshot({path:folder+'/'+tag+'-failed.png',timeout:5000}).catch(()=>{})
      throw e
    } finally {
      gate.resolve()
      await context.close()
    }
  }
  try {
    for(const [width,lang] of [[390,'zh'],[320,'zh'],[1440,'en']])await check(width,lang,'slow')
    for(const mode of ['boot','repeat','loaded','return'])await check(390,'zh',mode)
    await check(1440,'zh','switch')
    assert.deepEqual(problems,[])
  } finally {await browser.close()}
} finally {await server.close()}
