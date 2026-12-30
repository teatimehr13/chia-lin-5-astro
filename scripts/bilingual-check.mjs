import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {endUser,origin} from './p6a-client.mjs'
import {join,resolve} from 'node:path'
import {writeFileSync} from 'node:fs'
const local=process.argv[2]==='local'
const pending=process.argv[2]==='cloud-pending'
assert(local||pending||process.argv[2]==='cloud')
const base=local?'http://localhost:4799':origin
const dest=resolve(import.meta.dirname,'../evidence/private-preview')
const result={at:new Date(),local,pending,pages:[],checks:[],complete:false}
let step='session',browser
try{
 const account=local?null:await endUser()
 const get=async(label,path)=>{
   step=label
   const r=local?await fetch(base+path,{redirect:'manual'}):await account.request(path)
   result.pages.push([label,r.status])
   assert.equal(r.status,200)
   if(!local)assert(r.headers.get('x-robots-tag')?.includes('noindex'))
   const text=await r.text()
   if(!path.startsWith('/api/'))assert(text.includes('Product information comes from')||text.includes('產品資料來自本站型錄'))
   return text
 }
 const zh=await get('home','/'),en=await get('home-en','/en/')
 for(const s of [zh,en]){
   assert(!/company-stats|pd-ingredient|pd-summary|ct-description|two business days|Products in stock|Distribution certified|Years of experience/i.test(s))
   if(!pending)assert(!/Certified weight-management/i.test(s))
   assert.equal((s.match(/class="pd-pack"/g)||[]).length,8)
   assert.equal((s.match(/class="nw-tag"/g)||[]).length,5)
 }
 if(!pending)for(const t of ['For over 20 years','Taichung and Kaohsiung','For orders in central Taiwan','For partnerships in southern Taiwan','GDP-certified','PIC/S-compliant','AI-generated'])assert(en.includes(t))
 let zhCodes
 for(const lang of ['zh','en']){
   const english=lang==='en'
   const p=english?'/en/':'/'
   const archive=english?'/en/latest-news/':'/news/'
   const a=await get(lang+'-news',archive)
   for(const topic of ['guide','products','shipping','website'])assert(a.includes(archive+'category/'+topic+'/'))
   const shipping=await get(lang+'-shipping',archive+'category/shipping/')
   assert((shipping.match(/class="nr-story"/g)||[]).length===3)
   const second=await get(lang+'-news-2',archive+'?news_page=2')
   const links=Array.from((a+second).matchAll(/<a class="nr-story"[^>]*href="([^"]+)"/g),m=>m[1])
   assert.equal(new Set(links).size,6)
   for(const [index,link] of links.entries()){
     const story=await get(lang+'-story-'+index,link)
     assert(!/55688|Posts → Add New|消息請到後台/.test(story))
     assert(story.includes(english?'The news list shows':'消息列表會顯示'))
   }
   const contact=await get(lang+'-contact',english?'/en/contact-us/':'/contact/')
   assert(contact.includes('id="request"')&&(!local?contact.includes('data-mode="mock"'):true))
   const privacy=await get(lang+'-privacy',english?'/en/privacy/':'/privacy-policy/')
   assert(privacy.includes('localStorage'))
   const listing=await get(lang+'-products',p+'products/')
   assert(listing.includes('id="results"'))
   const cards=JSON.parse(await get(lang+'-index','/api/catalogue.json?lang='+lang)).filter(x=>!local||x.code!=='123456')
   assert.equal(cards.length,175)
   const codes=cards.map(x=>x.code)
   assert.equal(new Set(codes).size,175)
   if(english)assert.deepEqual(codes,zhCodes)
   else zhCodes=codes
   for(const code of ['170','209']){
     const html=await get(lang+'-'+code,cards.find(x=>x.code===code).url)
     assert(html.includes('<dd>'+code+'</dd>')&&html.includes(english?'approved package insert':'核准仿單'))
   }
 }
 step='layout'
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking']})
 for(const [width,height] of [[1440,900],[390,844]])for(const lang of ['zh','en']){
    const context=await browser.newContext({viewport:{width,height},isMobile:width===390,hasTouch:width===390,serviceWorkers:'block',acceptDownloads:false,reducedMotion:'reduce'})
    if(account)await account.protect(context)
    await context.route('**/*',route=>{
      const r=route.request(),u=new URL(r.url())
      if(u.origin!==base||r.method()!=='GET')return route.abort()
      return route.fallback()
    })
    const page=await context.newPage()
    const errors=[]
    page.on('pageerror',e=>errors.push(e.name))
    await page.goto(base+(lang==='zh'?'/':'/en/'),{waitUntil:'load',timeout:40000})
    await page.evaluate(()=>document.fonts.ready)
    const row=await page.evaluate(()=>({
      width:innerWidth,overflow:document.documentElement.scrollWidth-innerWidth,
      facts:document.querySelectorAll('.company-stats,.pd-ingredient,.ct-description').length,
      sections:Array.from(document.querySelectorAll('main>section'),el=>el.id),
      about:document.querySelectorAll('#about .company-intro>p').length,
      broken:Array.from(document.images).filter(i=>i.complete&&i.src&&!i.naturalWidth).length
    }))
    result.checks.push({lang,...row,errors})
    assert(row.facts===0&&row.about===2&&row.sections.length===7&&row.overflow<=1&&!errors.length&&!row.broken)
    if(!pending&&lang==='en')for(const i of [1,2]){
      await page.locator('#cities button').nth(i).evaluate(el=>el.click())
      assert((await page.locator('#branch p').innerText()).includes('Sanchong'))
    }
    await context.close()
 }
 result.complete=true
}catch(e){result.failed=step;result.line=e.stack?.match(/bilingual-check\.mjs:\d+/)?.[0];result.type=e.name;process.exitCode=1}
finally{await browser?.close()}
writeFileSync(join(dest,'pair-'+process.argv[2]+'-'+Date.now()+'.json'),JSON.stringify(result,null,2),{flag:'wx'})
console.log(JSON.stringify(result))
