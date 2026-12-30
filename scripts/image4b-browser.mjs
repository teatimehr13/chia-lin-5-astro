// Cold local Chrome visits. Baseline on 4501 is read-only, never authenticated.
import { chromium } from 'playwright'
import { mkdir,writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import paths from '../fixtures/paths.json' with {type:'json'}
import { startFour } from './four-lab.mjs'

const directory = 'evidence/4b/images'
await mkdir(directory,{recursive:true})
const scenarios = {
  home:'/', list:'/products/', product:paths.products.find(x=>x.code==='223').zh,
  news:'/news/', story:paths.stories[0].zh
}
const dimensions = [[1440,900,1],[390,844,2]]
// A private copy prevents other developers' Vite reloads from doubling traffic.
const {origin:lab,server,project} = await startFour('images',4613)
let browser
const report = { start:new Date(),lab,run:project.id,scenarios,rows:[] }
const save = async()=>writeFile(directory + '/browser.json', JSON.stringify(report,null,2))
async function visit(version, key, [width,height,dpr], sample) {
  const origin = version === 'before' ? 'http://localhost:4501' : lab
  const ctx = await browser.newContext({viewport:{width,height},deviceScaleFactor:dpr,isMobile:dpr===2,
    locale:'zh-TW',reducedMotion:'reduce',baseURL:origin,serviceWorkers:'block'})
  const blocked = [],errors = []
  await ctx.route('**/*', route => {
    const req = route.request()
    const url = new URL(req.url())
    if (req.method() === 'GET' && (url.origin === origin || ['data:','blob:'].includes(url.protocol))) return route.continue()
    blocked.push([req.method(),url.pathname])
    return route.abort()
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(15000)
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Network.enable')
  const records = new Map()
  cdp.on('Network.responseReceived', ({requestId,response,type}) => {
    const url = new URL(response.url)
    if (url.origin !== origin) return
    if (response.status >= 400) errors.push([response.status,url.pathname])
    records.set(requestId,{url:url.pathname+url.search,type,mime:response.mimeType,status:response.status})
  })
  cdp.on('Network.loadingFinished', ({requestId,encodedDataLength}) => {
    const entry = records.get(requestId)
    if (entry) entry.networkBytes = encodedDataLength
  })
  page.on('pageerror', error => errors.push(error.message.slice(0,200)))
  page.on('console', message=>{if (message.type()==='error') errors.push(message.text().slice(0,180))})
  await page.addInitScript(()=>{
    window.timings = {lcp:null,cls:0}
    new PerformanceObserver(list=>{
      for(const lcp of list.getEntries()) window.timings.lcp = Math.round(lcp.startTime)
    }).observe({type:'largest-contentful-paint',buffered:true})
    new PerformanceObserver(list=>{
      for(const shift of list.getEntries()) if (!shift.hadRecentInput) window.timings.cls += shift.value
    }).observe({type:'layout-shift',buffered:true})
  })
  const response = await page.goto(scenarios[key],{waitUntil:'load'})
  assert.equal(response.status(),200,key + '/' + version)
  await page.evaluate(async()=>{
    await document.fonts.ready
    await Promise.all([...document.images].filter(i=>i.offsetWidth && i.getBoundingClientRect().top < innerHeight)
      .map(i=>i.decode().catch(()=>{})))
  })
  await page.waitForTimeout(650)
  async function state() {
    const info = await page.evaluate(()=>{
      const local = src=>src && src.startsWith(location.origin) ? src.slice(location.origin.length) : ''
      const nav = performance.getEntriesByType('navigation')[0]
      return {...window.timings,ttfb:Math.round(nav.responseStart),load:Math.round(nav.loadEventEnd),
        fcp:Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0),
        overflow:document.documentElement.scrollWidth-innerWidth,
        images:[...document.images].map(i=>({
          url:local(i.currentSrc),original:i.dataset.original||local(i.currentSrc),loading:i.loading,priority:i.fetchPriority,
          box:[i.offsetWidth,i.offsetHeight],top:Math.round(i.getBoundingClientRect().top + scrollY),
          decoded:i.complete&&i.naturalWidth>0
        })),
        resources:performance.getEntriesByType('resource').map(r=>({
          url:local(r.name),bodyBytes:r.encodedBodySize,ms:Math.round(r.duration),end:Math.round(r.responseEnd)
        }))}
    })
    const images = [...records.values()].filter(r=>r.mime.startsWith('image/')).map(r=>({
      ...r,...info.resources.find(x=>x.url===r.url)
    }))
    delete info.resources
    return {...info, requests:records.size, imageRequests:images.length, networkBytes:images.reduce((n,i)=>n+(i.networkBytes??0),0),
      bodyBytes:images.reduce((n,i)=>n+(i.bodyBytes??0),0),imagesEnd:Math.max(0,...images.map(i=>i.end||0)),resources:images}
  }
  const initial = await state()
  const results = {version,key,width,height,dpr,sample,initial,errors,blocked}
  if (sample===0) {
    const shot = async name=>page.screenshot({path:directory + '/' + version + '-' + name + '-' + width + '.jpg',
      type:'jpeg',quality:91,animations:'disabled'})
    if(['home','list','product'].includes(key)) await shot(key)
    if (key==='home') {
      const buttons = page.locator('.photo-controls button[aria-pressed]')
      for(let i=1;i<await buttons.count();i++) {
        await buttons.nth(i).click()
        await page.locator('.consultation picture[aria-hidden=false] img').evaluate(i=>i.decode())
      }
      for(const section of ['#about','#products','#area']) {
        await page.locator(section).scrollIntoViewIfNeeded()
        await page.waitForTimeout(180)
        if(section==='#about')await shot('about')
      }
    }
    if (key==='product') {
      await page.locator('.photo-open').click()
      await page.locator('#product-zoom img').evaluate(i=>i.decode())
      await shot('zoom')
      results.zoom = await state()
      await page.locator('#product-zoom [data-slide="1"]').click()
      await page.locator('#product-zoom img').evaluate(i=>i.decode())
      await page.locator('#product-zoom .zoom-close').click()
      assert.equal(await page.locator('[data-photo="1"]').getAttribute('aria-pressed'),'true')
    }
    await page.evaluate(async()=>{
      for(let y=0;y<document.body.scrollHeight;y+=innerHeight){
        window.scrollTo({top:y,behavior:'instant'})
        await new Promise(r=>setTimeout(r,60))
      }
      await Promise.all([...document.images].filter(i=>i.offsetWidth).map(i=>i.decode().catch(()=>{})))
    })
    await page.waitForTimeout(300)
    results.explored = await state()
  }
  await ctx.close()
  console.log(version,key,width,sample,initial.imageRequests,initial.networkBytes,initial.fcp,initial.lcp,errors,blocked)
  report.rows.push(results)
  await save()
}
try {
  browser = await chromium.launch({channel:'chrome',headless:true})
  report.browser = browser.version()
  for (const origin of ['http://localhost:4501',lab]) for (const url of Object.values(scenarios)) {
    const r = await fetch(origin + url,{redirect:'error'})
    assert.equal(r.status,200)
    await r.arrayBuffer()
  }
  for(let sample=0;sample<3;sample++) for(const size of dimensions)
    for(const key of Object.keys(scenarios)) for(const version of sample%2?['after','before']:['before','after']) {
      if (sample>0 && ['news','story'].includes(key)) continue
      await visit(version,key,size,sample)
    }
  report.finish = new Date()
  await save()
  for(const row of report.rows) {
    assert.deepEqual(row.errors,[])
    assert.deepEqual(row.blocked,[])
    assert.equal(row.initial.overflow,0)
    if (row.version==='after') {
      const view = row.explored || row.initial
      assert.ok(view.resources.every(r=>!r.url.startsWith('/_emdash/api/media/file/')),JSON.stringify(row))
      if (row.explored) assert.ok(view.images.every(i=>!i.box[0]||i.decoded))
      if (row.explored && ['home','product'].includes(row.key)) {
        const old = report.rows.find(r=>r.version==='before'&&r.key===row.key&&r.width===row.width&&r.sample===0)
        // Compare in-layout frames after cycling through all slides/second album
        // image. Independent rounding of downsampled aspect ratios can shift 1px.
        const bound = row.key==='home' ? 19 : 4
        for (let i=0;i<bound;i++) {
          const before = old.explored.images[i].box, after = view.images[i].box
          assert.ok(after.every((n,j)=>Math.abs(n-before[j])<=2),JSON.stringify([row.key,row.width,i,before,after]))
        }
      }
    }
  }
} finally { await browser?.close(); await server.close() }
