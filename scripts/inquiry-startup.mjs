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
    const route=({logo:'#mast a.logo',crumb:'main .crumb-step a',news:'#mast .rail nav a[href="/news/"]'})[mode]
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
      // Set the existing amount on arrival, after the catalogue page saves its in-memory list.
      if(route)await page.addInitScript(()=>{
        const key='chia-lin.preview.inquiry.v2'
        const rows=JSON.parse(sessionStorage.getItem(key))
        if(!location.pathname.includes('/drug/')||rows?.length!==1||rows[0][0]!=='155')return
        rows[0][1]=42
        sessionStorage.setItem(key,JSON.stringify(rows))
      })
      delayed=true
      const navigation=click(page.locator('[data-code="220"] a'))
      await Promise.race([request.promise,delay(25000,null,{ref:false}).then(()=>assert.fail('No delayed request'))])
      if(mode==='loaded') {
        gate.resolve()
        await page.locator('.product-actions button[aria-label]').waitFor()
      }
      if(route)assert.deepEqual(await storage(),[['155',42]])
      let destination
      if(mode==='return')await click(page.locator('a[data-return]'))
      else {
        await click(pick)
        if(mode==='repeat')await click(pick)
        if(route){
          const link=page.locator(route).first()
          destination=new URL(await link.getAttribute('href'),origin).pathname
          await click(link)
        } else if(mode==='switch')await click(page.locator('#mast a.lang'))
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
        if(route)await page.waitForURL(url=>url.pathname===destination)
        if(mode==='switch')await page.waitForURL(url=>url.pathname.startsWith('/en/drug/'))
        if(!route)await page.locator('.product-actions button[aria-pressed=true]').waitFor()
        if(route)await page.waitForFunction(()=>document.querySelector('#carry b')?.textContent==='2')
        if(route||mode==='boot'||mode==='switch')await click(carry)
        await page.locator('#quote-preview').waitFor()
        assert.equal(await page.locator('#carry b').textContent(),'2')
        assert.equal(await page.locator('#quote-preview li').count(),2)
        assert.deepEqual(await storage(),[['155',route?42:1],['220',1]])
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
  // Leave browser-managed link gestures alone even before boot.js arrives.
  async function newTab(path,selector,tag,selection=false) {
    const context=await browser.newContext({baseURL:origin,viewport:{width:1440,height:960}})
    const page=await context.newPage()
    const gate=Promise.withResolvers(), held=Promise.withResolvers()
    let block=!selection
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url())
      if(url.origin!==origin&&!['data:','blob:'].includes(url.protocol))return route.abort()
      if(route.request().method()!=='GET'&&url.pathname!=='/api/catalogue.json'){
        problems.push(url.pathname)
        return route.abort()
      }
      if(block&&url.pathname===(selection?'/api/catalogue.json':'/mix/boot.js')){
        block=false
        held.resolve()
        await gate.promise
      }
      await route.continue()
    })
    try{
      if(selection){
        await page.goto('/en/products/')
        const cards=await (await fetch(origin+'/api/catalogue.json?lang=en')).json()
        await page.locator('#query').fill(cards.find(p=>p.code==='155').title)
        await page.locator('[data-code="155"] [data-pick]').click()
        await page.waitForFunction(()=>document.querySelector('#carry b').textContent==='1')
        block=true
      }
      const navigation=page.goto(path,{timeout:60000})
      await Promise.race([held.promise,delay(30000,null,{ref:false}).then(()=>assert.fail('No startup delay'))])
      if(selection){
        await page.locator('#request [name=company]').fill('Sample organisation')
        await page.locator('#iq-note').fill('Unsent note')
      }
      const link=page.locator(selector).first()
      const destination=new URL(await link.getAttribute('href'),origin)
      const opened=context.waitForEvent('page',{timeout:10000})
      await link.click({modifiers:['Control'],noWaitAfter:true})
      const other=await opened
      gate.resolve()
      await navigation
      await other.waitForURL(u=>u.pathname.toLowerCase()===destination.pathname.toLowerCase())
      await page.waitForFunction(()=>!!window.ChiaCatalog)
      assert.equal(new URL(page.url()).pathname,path)
      assert.equal(context.pages().length,2)
      if(selection){
        assert.equal(await page.locator('#request [name=company]').inputValue(),'Sample organisation')
        assert.equal(await page.locator('#iq-note').inputValue(),'Unsent note')
        for(const tab of [page,other])await tab.waitForFunction(()=>document.querySelector('#carry b')?.textContent==='1',null,{timeout:7500})
        await other.screenshot({path:folder+'/ctrl-zh.png'})
      }
      await page.screenshot({path:folder+'/ctrl-'+tag+'.png'})
      console.log('B52',tag,'original retained and new page landed')
      return destination.pathname
    }finally{gate.resolve();await context.close()}
  }
  try {
    for(const [width,lang] of [[390,'zh'],[320,'zh'],[1440,'en']])await check(width,lang,'slow')
    for(const mode of ['boot','repeat','loaded','return'])await check(390,'zh',mode)
    await check(1440,'zh','switch')
    await check(390,'zh','logo')
    await check(1440,'en','logo')
    await check(1440,'zh','crumb')
    await check(1440,'zh','news')
    for(const path of ['/news/','/en/','/en/contact-us/','/privacy-policy/'])
      await newTab(path,'#mast a.lang',path.split('/').filter(Boolean).join('-'))
    const detail=await newTab('/products/','a[data-product]','product')
    await newTab(detail,'a[data-return]','return')
    await newTab('/en/contact-us/','#mast a.lang','selection',true)
    assert.deepEqual(problems,[])
  } finally {await browser.close()}
} finally {await server.close()}
