import {localBrowser} from './browser.mjs'
const origin='http://localhost:4633'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const paths=JSON.parse(fs.readFileSync('src/site/paths.json'))
const product=paths.products.find(row=>row.code==='70')
const {browser,page}=await localBrowser(origin)
const report={start:new Date(),events:[],errors:[],complete:false}
const at=s=>page.locator(s).first()
const click=async s=>{await at(s).click()}
const nav=async path=>{
 const r=await page.goto(path,{waitUntil:'domcontentloaded'})
 assert.equal(r.status(),200,path)
 await page.waitForLoadState('load')
}
page.on('pageerror',e=>report.errors.push(e.message.slice(0,140)))
page.on('response',r=>{if(r.status()>=400)report.errors.push([new URL(r.url()).pathname,r.status()])})
try {
 for(const lang of ['zh','en']) for(const width of [1440,390]){
   const log=action=>report.events.push({lang,width,action})
   const path=lang==='en'?'/en/latest-news/':'/news/'
   await page.setViewportSize({width,height:width===390?844:900})
   await nav(product[lang])
   assert.ok(await page.locator('.album-thumbs [data-photo]').count()>1)
   const selected=()=>at('.album-thumbs [aria-pressed="true"]').getAttribute('data-photo')
   assert.equal(await selected(),'0')
   await click('.product-album [data-slide="1"]')
   assert.equal(await selected(),'1')
   await click('[data-photo="0"]')
   await page.keyboard.press('ArrowRight')
   assert.equal(await selected(),'1')
   await click('.photo-open')
   await at('#product-zoom[open]').waitFor()
   await page.keyboard.press('Home')
   assert.equal(await selected(),'0')
   await click('#product-zoom [data-slide="1"]')
   assert.equal(await selected(),'1')
   await page.screenshot({path:'evidence/ui/zoom-'+lang+'-'+width+'.jpg'})
   await page.keyboard.press('Escape')
   await at('#product-zoom').waitFor({state:'hidden'})
   assert.equal(await page.evaluate(()=>document.activeElement.className),'photo-open')
   log('gallery / dialog / arrows / Escape and focus')
   await nav(path)
   assert.equal(await page.locator('.nr-story').count(),5)
   if(lang==='zh'){
     await click('.nr-filters a:nth-of-type(2)')
     assert.ok(new URL(page.url()).pathname.match(/\/news\/category\/.+/))
     const visible=await page.locator('.nr-story').count()
     assert.ok(visible>0&&visible<5)
     await click('.nr-story')
     await click('.nr-back')
     assert.equal(await page.locator('.nr-story').count(),visible)
     await click('.nr-filters a:first-of-type')
     log('topic + article return')
   }
   await click('.nr-pages a[href*="news_page=2"]')
   assert.equal(await page.locator('.nr-story').count(),1)
   await click('.nr-story')
   await at('.nr-story-head').waitFor()
   await click('.nr-back')
   assert.equal(await page.locator('.nr-story').count(),1)
   await nav(path)
   await click('.nr-story')
   const before=await at('.nr-story-head h1').textContent()
   await click('.nr-adjacent a')
   assert.notEqual(await at('.nr-story-head h1').textContent(),before)
   log('pagination / article / adjacent')
   await click('#footer a[href="#top"]')
   await page.waitForFunction(()=>window.scrollY<3)
   log('footer scroll')
 }
 const index=await (await fetch(origin+'/sitemap.xml')).text()
 const sitemap=[...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>decodeURIComponent(new URL(m[1]).pathname))
 assert.equal(sitemap.length,463)
 assert.equal(new Set(sitemap).size,463)
 const expected=Object.values(paths).flatMap(list=>list.flatMap(row=>[row.zh,row.en])).filter(Boolean)
 for(const link of expected)assert.ok(sitemap.includes(decodeURIComponent(link)),link)
 report.sitemap={count:sitemap.length,expected:expected.length}
 for(const lang of ['zh','en']){
   const list=await (await fetch(origin+(lang==='en'?'/en':'')+'/index.json')).json()
   assert.equal(list.length,175)
   for(const p of paths.products)assert.equal(list.find(row=>row.code===p.code).url,p[lang])
 }
 report.searchIndex=350
 assert.deepEqual(report.errors,[])
 await page.setViewportSize({width:1500,height:980})
 await nav('/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin/content/products')
 await at('tbody tr').waitFor()
 await at('input[placeholder*="搜尋"]').waitFor()
 const start=page.getByRole('button',{name:'開始使用',exact:true})
 await page.waitForTimeout(500)
 if(await start.isVisible())await start.click()
 await page.waitForTimeout(450)
 report.admin=await page.evaluate(()=>({path:location.pathname,total:document.body.innerText.includes('175'),lang:document.documentElement.lang}))
 await page.screenshot({path:'evidence/ui/products-4633.png'})
 assert.ok(report.admin.total)
 report.complete=true
 console.log(report.events.length,report.sitemap,report.admin)
}finally{
 report.end=new Date()
 fs.writeFileSync('evidence/visitor.json',JSON.stringify(report,null,2))
 await browser.close()
}
