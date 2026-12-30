// Independent cold browser contexts, a warm server per build. No editor sessions.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { order, read, save, serve } from './perf4b-build.mjs'
import { targets } from './perf4b.mjs'

const scenarios = ['home','list','detail','category','news','contact','missing']
const sizes = [[1440,900,1],[390,844,2]]
export async function visit(browser,version,origin,key,iteration,[width,height,dpr],css='') {
  const context=await browser.newContext({baseURL:origin,viewport:{width,height},deviceScaleFactor:dpr,
    reducedMotion:'reduce',locale:'zh-TW',isMobile:dpr===2,serviceWorkers:'block'})
  const expected=key==='missing'?404:200
  const issues=[],records=new Map()
  try {
    await context.route('**/*',route=>{
      const request=route.request()
      const url=new URL(request.url())
      if (request.method()==='GET' && (url.origin===origin || ['data:','blob:'].includes(url.protocol))) return route.continue()
      issues.push('blocked '+request.method()+' '+url.pathname)
      return route.abort()
    })
    const page=await context.newPage()
    if (css) await page.route(origin+'/mix/site-extra.css',async route=>{
      const response=await route.fetch({maxRedirects:0})
      assert.equal(response.status(),200)
      await route.fulfill({response,body:(await response.text())+'\n'+css})
    })
    const cdp=await context.newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.setCacheDisabled',{cacheDisabled:true})
    cdp.on('Network.responseReceived',({requestId,response,type})=>{
      const url=new URL(response.url)
      if (url.origin!==origin) return
      if(response.status>=400 && !(type==='Document' && response.status===expected)) issues.push(response.status+' '+url.pathname)
      records.set(requestId,{path:url.pathname+url.search,type,mime:response.mimeType,status:response.status})
    })
    cdp.on('Network.loadingFinished',({requestId,encodedDataLength})=>{
      const record=records.get(requestId)
      if(record) record.bytes=encodedDataLength
    })
    page.on('pageerror',e=>issues.push(e.message.slice(0,150)))
    page.on('requestfailed',r=>issues.push(new URL(r.url()).pathname+' '+r.failure()?.errorText))
    page.on('console',m=>{
      if(m.type()==='error' && !(expected===404 && m.text().includes('404') &&
          new URL(m.location().url,origin).pathname===targets(version)[key])) issues.push(m.text().slice(0,150))
    })
    await page.addInitScript(()=>{
      window.paint={lcp:null,cls:0}
      new PerformanceObserver(list=>{
        for(const entry of list.getEntries())window.paint.lcp=entry.startTime
      }).observe({type:'largest-contentful-paint',buffered:true})
      new PerformanceObserver(list=>{
        for(const entry of list.getEntries())if(!entry.hadRecentInput)window.paint.cls+=entry.value
      }).observe({type:'layout-shift',buffered:true})
    })
    const response=await page.goto(targets(version)[key],{waitUntil:'load',timeout:30000})
    assert.equal(response.status(),expected)
    await page.evaluate(async()=>{
      await document.fonts.ready
      await Promise.all([...document.images].filter(i=>i.offsetWidth && i.getBoundingClientRect().top<innerHeight)
        .map(i=>i.decode().catch(()=>{})))
    })
    await page.waitForTimeout(650)
    const metrics=await page.evaluate(()=>{
      const nav=performance.getEntriesByType('navigation')[0]
      return {...window.paint,ttfb:nav.responseStart,fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
        load:nav.loadEventEnd,html:nav.encodedBodySize,overflow:document.documentElement.scrollWidth-innerWidth,
        inline:window.ChiaWP.catalog.items.length,ready:!!window.ChiaCatalog}
    })
    const resources=[...records.values()]
    const dynamic=resources.filter(r=>/^\/(?:_image\?|_emdash\/api\/media\/file\/)/.test(r.path))
    const images=resources.filter(r=>r.mime.startsWith('image/'))
    const size=entries=>entries.reduce((sum,e)=>sum+(e.bytes||0),0)
    const payload=()=>[...records.values()].filter(r=>r.path.startsWith('/api/catalogue.json'))
    const row={version,key,iteration,width,height,dpr,css,issues,...metrics,requests:resources.length,bytes:size(resources),
      activeButtons:await page.locator('#categories button').count(),
      images:images.length,imageBytes:size(images),media:dynamic.length,mediaPaths:dynamic.map(r=>r.path),
      byType:Object.fromEntries([...new Set(resources.map(r=>r.type))].map(type=>[type,size(resources.filter(r=>r.type===type))])),
      fonts:resources.filter(r=>r.type==='Font').map(r=>[r.path,r.bytes]),
      eagerSearch:payload().length,unfinished:resources.filter(r=>!r.bytes).map(r=>r.path)}
    if (key==='home' && iteration===0) {
      const open=page.locator('.tools [data-search]')
      const field=page.locator('dialog input[type=search]')
      const search=async()=>{
        await open.click()
        await field.fill('ＡＣ４２５７０１００')
        await page.locator('dialog .results > div').first().waitFor()
        assert.equal(await page.locator('dialog .results > div').count(),1)
        assert.match(await page.locator('dialog .pack-summary').textContent(),/品號 70\b/)
        return payload().length
      }
      const first=await search()
      await page.locator('dialog #close').click()
      const second=await search()
      await page.locator('dialog .results button').click()
      await page.goto('/en/',{waitUntil:'load'})
      await open.click()
      await page.locator('dialog [data-list]').click()
      const restored=await page.locator('dialog .pack-summary').textContent()
      assert.match(restored,/No\. 70\b/)
      row.actions={first,second,restored:true,requests:payload()}
    }
    return row
  } finally { await context.close() }
}

async function run(browser,version,trace,font) {
  const result={version,build:read('builds')[version].build,start:new Date(),browser:browser.version(),visits:[],media:{},complete:false}
  const persist=()=>save((font?'font-':trace?'trace-':'browser-')+version,result)
  const server=await serve(version)
  const {origin}=server
  try {
    result.startedServing=new Date()
    for(const key of scenarios) {
      const r=await fetch(origin+targets(version)[key],{redirect:'error'})
      assert.equal(r.status,key==='missing'?404:200)
      await r.arrayBuffer()
    }
    for(let i=0;i<(font?6:trace?1:3);i++) for(const size of trace?[sizes[0]]:sizes) for(const key of trace?['list','category']:scenarios) {
      const css=!font?'':[1,4].includes(i)?'#categories > a {font-family:system-ui,sans-serif !important}':
        [2,3].includes(i)?'@media (scripting: enabled) {#categories > a {display:none}}':''
      const row=await visit(browser,version,origin,key,i,size,css)
      result.visits.push(row)
      console.log(version,row.width,key,i,row.requests,row.bytes,row.byType.Font,Math.round(row.fcp),Math.round(row.lcp),row.issues)
      persist()
    }
    // No timing run carries the probe. Replay only the dynamic media paths afterwards.
    for(const path of new Set(result.visits.flatMap(v=>v.mediaPaths))) {
      const r=await fetch(origin+path,{headers:{'x-lab-probe':'local'},redirect:'error'})
      await r.arrayBuffer()
      result.media[path]={status:r.status,d1:JSON.parse(r.headers.get('x-lab-d1')),storage:JSON.parse(r.headers.get('x-lab-storage'))}
      assert.equal(r.status,200)
    }
    for(const row of result.visits) {
      assert.deepEqual(row.issues,[])
      assert.ok(row.ready && row.fcp>0 && row.lcp>0 && row.load>0 && row.html>0,JSON.stringify(row))
      assert.equal(row.overflow,0)
      assert.equal(row.eagerSearch,0)
      if(row.actions) {
        const expected=version==='before'?0:1
        assert.equal(row.actions.first,expected)
        assert.equal(row.actions.second,expected)
        assert.deepEqual(row.actions.requests.map(r=>r.path),expected?[
          '/api/catalogue.json?lang=zh','/api/catalogue.json?lang=en&code=70','/api/catalogue.json?lang=en'
        ]:[])
      }
    }
    server.verify()
    result.complete=true
  } finally {
    result.finish=new Date()
    result.flags=server.flags()
    persist()
    await server.close()
  }
}
if (import.meta.main) {
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--no-first-run']})
  try {
    const versions=process.argv.slice(2).filter(v=>!['--trace','--font'].includes(v))
    for(const version of versions.length?versions:order) {
      assert.ok(order.includes(version))
      await run(browser,version,process.argv.includes('--trace')||process.argv.includes('--font'),process.argv.includes('--font'))
    }
  } finally { await browser.close() }
}
