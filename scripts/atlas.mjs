// Per-URL visual evidence at 3 breakpoints. Full-size reading copies of each
// template and each news article are captured separately by compare.mjs.
import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const mode=process.argv[2]
const origin={wp:'http://127.0.0.1:53570',site:'http://localhost:4601',preview:'http://localhost:4602'}[mode]
assert.ok(origin)
const source=JSON.parse(fs.readFileSync('src/site/paths.json'))
const folder='evidence/atlas/'+mode
fs.mkdirSync(folder,{recursive:true})
const file=folder+'/index.json'
const data=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):{}
const browser=await chromium.launch({channel:'chrome',headless:true})
const context=await browser.newContext({locale:'zh-TW',deviceScaleFactor:0.45,reducedMotion:'reduce',serviceWorkers:'block'})
const cache=new Map()
const pause=ms=>new Promise(r=>setTimeout(r,ms))
const queue=[]
for(const record of [...source.categories,...source.products]){
 for(const lang of ['zh','en']){
  const key=lang+'-'+(record.code||'cat-'+record.id)
  if(process.argv[3]&&!(new RegExp(process.argv[3])).test(key))continue
  if(data[key]?.complete&&data[key].status===200&&!data[key].issues.length&&process.env.REFRESH!=='1')continue
  queue.push({key,path:record[lang],lang})
 }
}
let count=0
async function task(){
 const page=await context.newPage()
 let row
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url())
  if(['blob:','data:'].includes(url.protocol))return route.continue()
  if(url.origin!==origin||req.method()!=='GET')return route.abort()
  if(!['stylesheet','image','font','script'].includes(req.resourceType())||url.pathname.includes('@vite'))return route.continue()
  if(cache.has(url.href))return route.fulfill(await cache.get(url.href))
  const asset=route.fetch({maxRedirects:0,timeout:30000}).then(async response=>{
    const body=await response.body(),type=response.headers()['content-type']
    const result={status:response.status(),body,contentType:type}
    await response.dispose()
    return result
  }).catch(()=>({status:503,body:''}))
  cache.set(url.href,asset)
  const res=await asset
  if(res.status!==200)cache.delete(url.href)
  return route.fulfill(res)
 })
 page.on('pageerror',e=>row?.issues.push(e.message.slice(0,140)))
 page.on('response',res=>{if(res.status()>=400)row?.issues.push([res.status(),new URL(res.url()).pathname])})
 while(queue.length){
  const {key,path,lang}=queue.shift()
  row={path,lang,started:new Date(),issues:[],screens:[]}
  try{
   await page.setViewportSize({width:1440,height:960})
   const response=await page.goto(origin+path,{waitUntil:'domcontentloaded',timeout:30000})
   row.status=response.status()
   row.finalPath=new URL(page.url()).pathname
   await page.evaluate(async()=>{
    for(const i of document.images)i.loading='eager'
    await document.fonts.ready
    await Promise.race([Promise.allSettled([...document.images].map(i=>i.decode())),new Promise(done=>setTimeout(done,3500))])
   })
   for(const w of [1440,820,390]){
    if(w!==1440)await page.setViewportSize({width:w,height:w===820?1050:844})
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    const result=await page.evaluate(()=>({height:document.documentElement.scrollHeight,overflow:document.documentElement.scrollWidth-innerWidth,heads:[...document.querySelectorAll('h1')].filter(e=>e.offsetWidth).map(h=>h.textContent.trim()),images:[...document.images].filter(i=>i.offsetWidth&&!i.naturalWidth).length}))
    await page.screenshot({path:folder+'/'+key+'-'+w+'.jpg',type:'jpeg',quality:75,fullPage:true,animations:'disabled',timeout:14000})
    row.screens.push({...result,w})
   }
   row.complete=true
  }catch(e){row.issues.push(e.message.slice(0,200))}
  data[key]={...row,finished:new Date()}
  row=null
  count++
  if(count%5===0||!queue.length)fs.writeFileSync(file,JSON.stringify(data,null,2))
  if(count%50===0||!queue.length)console.log(mode,count,'remaining',queue.length,'incomplete',Object.values(data).filter(x=>!x.complete||x.issues.length).length)
  await pause(15)
 }
}
try{await Promise.all(Array.from({length:mode==='wp'?1:2},task))}finally{await browser.close()}
