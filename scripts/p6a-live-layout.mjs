import {origin,endUser,out} from './p6a-client.mjs'
import {chromium} from 'playwright'
import {join} from 'node:path'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const audit={at:new Date(),type:'isolated Chrome via same-host Access request routing, cache disabled',pages:[],complete:false}
const id=Date.now()
let browser
try{
 assert.equal(process.argv.length,2)
 const {protect}=await endUser()
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking']})
 for(const [w,h] of [[1440,960],[390,844]]){
  const context=await browser.newContext({acceptDownloads:false,serviceWorkers:'block',viewport:{width:w,height:h},isMobile:w===390,hasTouch:w===390,
    locale:'zh-TW',reducedMotion:'reduce'})
  await protect(context)
  const p=await context.newPage()
  await p.addInitScript(()=>{
    window.lastLCP=null
    new PerformanceObserver(list=>{for(const e of list.getEntries())window.lastLCP=Math.round(e.startTime)}).observe({type:'largest-contentful-paint',buffered:true})
  })
  let row
  p.on('request',()=>row.requests++)
  p.on('response',r=>{if(r.status()>=400)row.failures.push(r.status())})
  p.on('pageerror',()=>row.pageErrors++)
  for(const [label,path] of [['home','/'],['list','/products/'],['detail','/en/drug/trial-product-001/']]){
    row={label,width:w,at:new Date(),requests:0,failures:[],pageErrors:0}
    audit.pages.push(row)
    const r=await p.goto(origin+path,{waitUntil:'load',timeout:55000})
    assert(new URL(p.url()).origin===origin&&r.status()===200)
    await p.evaluate(()=>document.fonts.ready)
    await p.waitForTimeout(1350)
    const metrics=await p.evaluate(()=>{
      const n=performance.getEntriesByType('navigation')[0]
      const meta=document.querySelector('meta[name=robots]')?.content
      const canonical=document.querySelector('link[rel=canonical]')?.href
      return {language:document.documentElement.lang,canonical:!!canonical&&new URL(canonical).origin===location.origin,
        robots:!!meta?.includes('noindex'),title:!!document.title,h1:document.querySelectorAll('h1').length,
        overflow:document.documentElement.scrollWidth-innerWidth,failedImages:Array.from(document.images).filter(i=>i.complete&&i.src&&!i.naturalWidth).length,
        width:innerWidth,ttfb:Math.round(n.responseStart),load:Math.round(n.loadEventEnd),lcp:window.lastLCP}
    })
    Object.assign(row,metrics)
    assert(metrics.robots&&metrics.language===(label==='detail'?'en':'zh-TW')&&metrics.title&&metrics.width===w)
    row.file='layout-'+id+'-'+w+'-'+label+'.jpg'
    const bytes=await p.screenshot({type:'jpeg',quality:78,animations:'disabled'})
    writeFileSync(join(out,row.file),bytes,{flag:'wx'})
    console.log(label,w,row.ttfb,row.lcp,row.requests,row.failures.length,row.overflow,row.failedImages)
    assert(row.requests<90&&row.failures.length<3&&row.overflow<=1)
  }
  await context.close()
 }
 audit.complete=true
}catch(e){audit.failedAt=e.stack?.match(/p6a-live-layout\.mjs:\d+/)?.[0]??'client';process.exitCode=1}
finally{
 await browser?.close()
 const name='layout-'+id+'.json'
 audit.end=new Date()
 writeFileSync(join(out,name),JSON.stringify(audit,null,2)+'\n',{flag:'wx'})
 console.log(name,audit.complete)
}
