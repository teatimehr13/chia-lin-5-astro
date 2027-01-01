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
  async function repeatSwitch(lang,second,remove=false){
    const context=await browser.newContext({baseURL:origin,viewport:{width:1440,height:960},reducedMotion:'reduce'})
    const p=await context.newPage()
    const tag=(remove?'clear-':'again-')+lang+'-'+second
    const url=lang==='zh'?'/':'/en/'
    const destination=lang==='zh'?'/en/':'/'
    const link=p.locator('#mast a.lang')
    await context.route('**/*',r=>{
      const req=r.request(), u=new URL(req.url())
      if(u.origin!==origin || !(req.method()==='GET'||u.pathname==='/api/catalogue.json')) return r.abort()
      return r.continue()
    })
    const add=async text=>{
      await p.locator('#mast [data-search]').click()
      await p.locator('dialog input').fill(text)
      await p.locator('dialog .results button').click()
      await p.locator('dialog #close').click()
    }
    const check=async(kind,codes)=>{
      const opened=kind==='ctrl'?context.waitForEvent('page'):p
      await link.click({modifiers:kind==='ctrl'?['Control']:[]})
      const tab=await opened
      await tab.waitForURL(u=>u.pathname===destination)
      await tab.waitForFunction(n=>!!window.ChiaCatalog&&document.querySelector('#carry b')?.textContent===(n?String(n):''),codes.length)
      const items=await tab.evaluate(()=>JSON.parse(sessionStorage.getItem('chia-lin.preview.inquiry.v2')||'[]').map(r=>r.slice(0,2)))
      assert.deepEqual(items,codes.map(code=>[code,1]))
      await tab.locator('#carry').click()
      await tab.locator('#quote-preview').waitFor()
      await tab.screenshot({path:folder+'/'+tag+'-'+codes.length+'.png'})
      if(tab!==p){
        assert(!new URL(await link.getAttribute('href'),origin).hash)
        await tab.close()
        await p.bringToFront()
      }
    }
    try{
      await p.goto(url)
      await add('AC42570100')
      await check('ctrl',['70'])
      if(remove){
        await p.locator('#carry').click()
        await p.locator('#quote-preview li button').first().click()
        await p.waitForFunction(()=>!sessionStorage.getItem('chia-lin.preview.inquiry.v2'))
        await p.keyboard.press('Escape')
        await check(second,[])
      }else{
        await add('233')
        await check(second,['70','233'])
      }
      console.log('B54',tag,'latest selection OK')
    }finally{await context.close()}
  }
  // Leave browser-managed link gestures alone even before boot.js arrives.
  async function newTab(path,selector,tag,selection=false,stage=selection&&path!=='/products/'?'query':'boot') {
    const context=await browser.newContext({baseURL:origin,viewport:{width:1440,height:960}})
    const page=await context.newPage()
    const gate=Promise.withResolvers(), held=Promise.withResolvers()
    const contact=selection===true
    const related=tag.startsWith('related-')
    const returning=tag.startsWith('page2-')||related
    let block=!selection
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url())
      if(url.origin!==origin&&!['data:','blob:'].includes(url.protocol))return route.abort()
      if(route.request().method()!=='GET'&&url.pathname!=='/api/catalogue.json'){
        problems.push(url.pathname)
        return route.abort()
      }
      if(block&&stage!=='ready'&&url.pathname===(stage==='query'?'/api/catalogue.json':'/mix/boot.js')){
        block=false
        held.resolve()
        await gate.promise
      }
      await route.continue()
    })
    try{
      if(selection&&selection!=='empty'){
        await page.goto(contact?'/en/products/':'/products/')
        const cards=await (await fetch(origin+'/api/catalogue.json?lang='+(contact?'en':'zh'))).json()
        await page.locator('#query').fill(cards.find(p=>p.code==='155').title)
        await page.locator('[data-code="155"] [data-pick]').click()
        await page.waitForFunction(()=>document.querySelector('#carry b').textContent==='1')
        if(!contact){
          await page.locator('#carry').click()
          await page.locator('#quote-preview .quote-actions a').click()
          await page.locator('#iq-rows [data-qty]').fill('42')
          await page.keyboard.press('Tab')
        }
      }
      if(returning){
        await page.goto((tag.includes('-en')?'/en/products/':'/products/')+(related?'':'?catalog_page=2'))
        await page.waitForFunction(()=>!!window.ChiaCatalog)
        if(related)await page.locator('#query').fill('176')
        await page.evaluate(async()=>{
          await document.fonts.ready
          scrollTo({top:92,behavior:'instant'})
        })
        if(related){
          await page.locator('#results a[data-product="176"]').first().click()
          await page.locator('#product .related a[data-product="175"]').first().waitFor()
        }
      }
      block=true
      const navigation=returning
        ?page.locator(related?'#product .related a[data-product="175"]':'#results a[data-product="244"]').first().click({noWaitAfter:true})
        :page.goto(path,{timeout:60000})
      if(stage==='ready'){
        await navigation
        await page.waitForURL(u=>u.pathname===path)
        await page.waitForFunction(()=>document.querySelector('#carry b')?.textContent==='1')
      }else await Promise.race([held.promise,delay(30000,null,{ref:false}).then(()=>assert.fail('No startup delay'))])
      if(contact){
        await page.locator('#request [name=company]').fill('Sample organisation')
        await page.locator('#iq-note').fill('Unsent note')
      }
      const link=page.locator(selector).first()
      const destination=new URL(await link.getAttribute('href'),page.url())
      const opened=context.waitForEvent('page',{timeout:10000})
      await link.click({modifiers:['Control'],noWaitAfter:true})
      const other=await opened
      gate.resolve()
      await navigation
      await other.waitForURL(u=>u.pathname.toLowerCase()===destination.pathname.toLowerCase())
      await page.waitForFunction(()=>!!window.ChiaCatalog)
      assert.equal(new URL(page.url()).pathname,path)
      assert.equal(context.pages().length,2)
      if(contact){
        assert.equal(await page.locator('#request [name=company]').inputValue(),'Sample organisation')
        assert.equal(await page.locator('#iq-note').inputValue(),'Unsent note')
        for(const tab of [page,other])await tab.waitForFunction(()=>document.querySelector('#carry b')?.textContent==='1',null,{timeout:7500})
        await other.screenshot({path:folder+'/ctrl-zh.png'})
      }
      if(selection==='cart')for(const tab of [page,other]){
        await tab.waitForFunction(()=>document.querySelector('#carry b')?.textContent==='1')
        const rows=await tab.evaluate(()=>JSON.parse(sessionStorage.getItem('chia-lin.preview.inquiry.v2')).map(row=>row.slice(0,2)))
        assert.deepEqual(rows,[['155',42]])
        assert(!new URL(tab.url()).hash.startsWith('#clq='))
      }
      if(selection==='empty')for(const tab of [page,other]){
        await tab.waitForFunction(()=>!!window.ChiaCatalog)
        assert.equal(await tab.locator('#carry b').textContent(),'')
      }
      if(returning){
        await other.bringToFront()
        const from=new URLSearchParams(new URL(page.url()).hash.split('?')[1])
        const code=related?'176':'244', param=related?'q':'catalog_page', value=related?'176':'2'
        assert.equal(from.get('item'),code)
        assert.equal(from.get(param),value)
        await other.waitForFunction(code=>document.activeElement.dataset.product===code,code,{timeout:5000})
        await other.evaluate(()=>document.fonts.ready)
        const y=await other.evaluate(()=>scrollY)
        console.log('B58',tag,other.url(),'y',y,'original',from.get('y'))
        assert.equal(new URL(other.url()).searchParams.get(param),value)
        assert(Math.abs(y-Number(from.get('y')))<2)
        await other.screenshot({path:folder+'/destination-'+tag+'.png'})
      }
      if(destination.hash==='#service'||destination.hash==='#about'){
        await other.bringToFront()
        await other.waitForLoadState('load')
        const target=other.locator(destination.hash)
        await target.waitFor()
        await other.waitForTimeout(600)
        const y=(await target.boundingBox()).y
        assert.equal(new URL(other.url()).hash,destination.hash)
        console.log(tag.startsWith('home-')?'B57':'B56',tag,stage,'section top',y)
        assert(y>=0&&y<140,'section top '+y)
        await other.screenshot({path:folder+'/destination-'+tag+'.png'})
      }
      await page.screenshot({path:folder+'/ctrl-'+tag+'.png'})
      console.log(selection==='cart'?'B55':'B52',tag,'original retained and new page landed')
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
    for(const lang of ['zh','en'])for(const mode of ['ctrl','regular']){
      await repeatSwitch(lang,mode)
      await repeatSwitch(lang,mode,true)
    }
    const zh=await (await fetch(origin+'/api/catalogue.json?lang=zh')).json()
    const product=zh.find(c=>c.code==='220').url
    await newTab('/products/','#results [data-product]','cart-product','cart')
    for(const [tag,selector] of [['return','a[data-return]'],['logo','#mast a.logo'],
      ['news','#mast .rail a[href="/news/"]'],['switch','#mast a.lang'],['inquiry','#mast .rail a[data-inquiry]']])
      await newTab(product,selector,'cart-'+tag,'cart')
    for(const [path,selector,tag,stage] of [
      ['/contact/','#mast .rail a[href="/#service"]','service-zh','boot'],
      ['/contact/','#mast .rail a[href="/#service"]','service-zh-ready','ready'],
      ['/en/contact-us/','#mast .rail a[href="/en/#service"]','service-en'],
      ['/contact/','#mast .rail a[href="/#about"]','about-zh']
    ])await newTab(path,selector,tag,'cart',stage)
    for(const lang of ['zh','en']){
      const base=lang==='zh'?'/':'/en/'
      for(const section of ['about','service']){
        await newTab(base,'#mast .rail a[href$="#'+section+'"]','home-'+lang+'-'+section,'cart','ready')
      }
      const cards=await (await fetch(origin+'/api/catalogue.json?lang='+lang)).json()
      await newTab(cards.find(c=>c.code==='175').url,'a[data-return]','related-'+lang,'cart',lang==='zh'?'query':'boot')
      const detail=cards.find(c=>c.code==='244').url
      if(lang==='zh')await newTab(detail,'a[data-return]','page2-zh-empty','empty','boot')
      else await newTab(cards.find(c=>c.code==='175').url,'a[data-return]','related-en-empty','empty','boot')
      for(const stage of ['boot','query','ready']){
        await newTab(detail,'a[data-return]','page2-'+lang+'-'+stage,'cart',stage)
      }
    }
    assert.deepEqual(problems,[])
  } finally {await browser.close()}
} finally {await server.close()}
