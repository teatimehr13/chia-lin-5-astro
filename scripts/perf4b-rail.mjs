// Focused rerun for the category rail. Keep the original browser and HTTP files.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { indexFour } from './perf4b-index.mjs'
import { prepare,read,save,serve } from './perf4b-build.mjs'
import { sample,targets,quantile } from './perf4b.mjs'
import { visit } from './perf4b-browser.mjs'

const result={start:new Date(),runs:[],noJs:[],http:{},complete:false}
const sizes=[[1440,900,1],[390,844,2]]
const paths=targets('after')
const pages=['list','category']
const original=read('http-after')
const saveRun=()=>save('rail',result)
const source=await prepare('after',async project=>{
  result.index=await indexFour(resolve(project.dir,'.local/db',project.id))
})
result.build=source
const server=await serve('after',source)
const {origin}=server
let browser
try {
  await sample(origin,'home','/',true)
  for(const key of pages) {
    const path=paths[key]
    const row=result.http[key]={probe:await sample(origin,key,path,true),times:[]}
    assert.deepEqual(row.probe.d1,original.probes[key][0].d1)
    await sample(origin,key,path)
    for(let i=0;i<20;i++)row.times.push(await sample(origin,key,path))
    row.p50=quantile(row.times.map(r=>r.ttfb))
    row.p95=quantile(row.times.map(r=>r.ttfb),.95)
    console.log(key,row.probe.bytes,row.probe.d1,row.p50,row.p95)
    saveRun()
  }
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--no-first-run']})
  result.chrome=browser.version()
  for(let i=0;i<3;i++) for(const size of sizes) for(const key of pages) {
    const row=await visit(browser,'after',origin,key,i,size)
    result.runs.push(row)
    saveRun()
    console.log(key,size[0],row.bytes,row.byType.Font,row.activeButtons,row.cls,row.issues)
    assert.ok(row.activeButtons>0 && !row.issues.length && !row.unfinished.length && !row.overflow)
  }
  for(const [width,height,dpr] of sizes) {
    const context=await browser.newContext({baseURL:origin,javaScriptEnabled:false,
      viewport:{width,height},deviceScaleFactor:dpr,isMobile:dpr===2,serviceWorkers:'block'})
    try {
      await context.route('**/*',route=>new URL(route.request().url()).origin===origin &&
        route.request().method()==='GET'?route.continue():route.abort())
      const page=await context.newPage()
      await page.goto(paths.list,{waitUntil:'load'})
      const nav=page.locator('#categories')
      const summaries=nav.locator('details > summary')
      const visible=()=>nav.locator('a:visible').count()
      const row={width,all:await nav.locator('a').count(),visible:await visible(),summaries:await summaries.count()}
      if(await nav.isVisible()) for(const child of await summaries.all()){
        if(await child.isVisible())await child.press('Space')
      }
      row.open=await visible()
      result.noJs.push(row)
      console.log('no-JS',row)
      saveRun()
    } finally { await context.close() }
  }
  for(const row of result.noJs) assert.ok(row.open>=44,'Check category links without scripting')
  server.verify()
  result.complete=true
} finally {
  await browser?.close()
  await server.close()
  result.finish=new Date()
  saveRun()
}
