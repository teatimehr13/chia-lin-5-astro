import {chromium} from 'playwright'
import {mkdirSync,readFileSync,writeFileSync,existsSync} from 'node:fs'
import assert from 'node:assert/strict'
const mode=process.argv[2]
const origin={wp:'http://127.0.0.1:53570',site:'http://localhost:4601',preview:'http://localhost:4602'}[mode]
assert.ok(origin)
const paths=JSON.parse(readFileSync('fixtures/paths.json'))
const root='evidence/screens/'+mode
mkdirSync(root,{recursive:true})
const file=root+'/metrics.json'
const data=existsSync(file)?JSON.parse(readFileSync(file)):{}
const browser=await chromium.launch({channel:'chrome',headless:true})
const ctx=await browser.newContext({locale:'zh-TW',reducedMotion:'reduce',timezoneId:'Asia/Taipei',serviceWorkers:'block'})
const page=await ctx.newPage()
let row
await ctx.route('**/*',r=>{
 const u=new URL(r.request().url())
 return (u.origin===origin&&r.request().method()==='GET')||['blob:','data:'].includes(u.protocol)?r.continue():r.abort()
})
page.on('pageerror',e=>row?.error.push(e.message.slice(0,190)))
page.on('console',e=>{if(e.type()==='error')row?.console.push(e.text().slice(0,180))})
page.on('response',r=>{if(r.status()>=400)row?.network.push([r.status(),new URL(r.url()).pathname])})
page.on('requestfailed',r=>{if(!r.failure()?.errorText.includes('ABORTED'))row?.network.push(['failed',new URL(r.url()).pathname])})
const cases=[]
for(const lang of ['zh','en']){
 const en=lang==='en'
 const add=(id,path)=>cases.push([lang+'-'+id,path])
 add('home',en?'/en/':'/')
 add('catalog',en?'/en/products/':'/products/')
 add('product',paths.products.find(p=>p.code==='70')[lang])
 add('news',en?'/en/latest-news/':'/news/')
 add('story',en?'/en/news-sample-1-en/':'/news-sample-1/')
 add('contact',en?'/en/contact-us/':'/contact/')
 add('privacy',en?'/en/privacy/':'/privacy-policy/')
 add('category',paths.categories.find(p=>p.slug==='nervous')[lang])
 add('sub',paths.categories.find(p=>p.slug==='antidepressants')[lang])
 add('search',(en?'/en/':'/')+'?s='+(en?'Fluoxetine':encodeURIComponent('伏憂')))
 add('404',(en?'/en/':'/')+'404-test-page/')
 for(const p of paths.stories.filter(p=>p[lang]&&!p[lang].includes('sample-1')))add('story-'+p.id,p[lang])
}
const selected=process.argv[3]||''
try{
 for(const [name,path] of cases){
  if(selected&&!new RegExp(selected).test(name))continue
  for(const width of [1440,820,390,320]){
   const key=name+'-'+width
   if(process.env.RESUME&&data[key]?.finished)continue
   await page.setViewportSize({width,height:width>1000?960:width>500?1050:844})
   row={path,width,started:new Date(),error:[],console:[],network:[]}
   try{
    const r=await page.goto(origin+path,{waitUntil:'domcontentloaded',timeout:35000})
    row.status=r.status()
    await page.evaluate(async()=>{
     document.querySelectorAll('img[loading=lazy]').forEach(e=>e.loading='eager')
     await document.fonts.ready
     await Promise.race([Promise.allSettled([...document.images].map(e=>e.decode())),new Promise(done=>setTimeout(done,5000))])
    })
    await page.waitForTimeout(300)
    const metrics=await page.evaluate(()=>{
      const box=x=>{const e=document.querySelector(x);if(!e)return;let {x:left,y,width,height}=e.getBoundingClientRect();return [left,y+scrollY,width,height].map(Math.round)}
      const html=document.documentElement
      return {title:document.title,lang:html.lang,overflow:html.scrollWidth-innerWidth,total:html.scrollHeight,
       heads:[...document.querySelectorAll('h1')].filter(e=>e.offsetWidth).map(e=>e.textContent.trim().slice(0,125)),
       sections:Object.fromEntries(['#mast','#hero','#about','#service','#products','#area','#news','#contact','#listing','#product','#newsroom','#inquiry','#footer','main'].map(x=>[x,box(x)])),
       images:[...document.images].filter(i=>i.offsetWidth&&i.complete&&!i.naturalWidth).map(i=>i.getAttribute('src')?.slice(0,95)),
       ttfb:Math.round(performance.getEntriesByType('navigation')[0].responseStart),requests:performance.getEntriesByType('resource').length}
    })
    Object.assign(row,metrics)
    await page.screenshot({path:root+'/'+key+'.jpg',type:'jpeg',quality:86,animations:'disabled',fullPage:true,timeout:20000})
    if(name==='zh-home'&&width===1440){
      await page.locator('a[href="#news"]').first().click()
      await page.waitForTimeout(700)
      await page.screenshot({path:root+'/news-anchor.jpg',type:'jpeg',quality:90})
      await page.locator('#browse').click()
      await page.locator('#mega').waitFor({state:'visible'})
      await page.screenshot({path:root+'/mega.jpg',type:'jpeg',quality:90})
    }
    row.finished=new Date()
   }catch(e){row.error.push(e.message.slice(0,240))}
   console.log(key,row.status,row.overflow,row.error.length,row.network.length)
   data[key]=row
   writeFileSync(file,JSON.stringify(data,null,2))
   row=null
  }
 }
}finally{await browser.close()}
