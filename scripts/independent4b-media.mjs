import {localBrowser} from './browser.mjs'
import {mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const dir='evidence/4b/independent/'
mkdirSync(dir,{recursive:true})
const origin='http://localhost:4799'
const {browser,context,page}=await localBrowser(origin)
const report={start:new Date(),requests:[],responses:[],errors:[],blocked:[]}
page.setDefaultTimeout(50000)
try{
  await context.route('**/*',route=>{
    if(['GET','HEAD'].includes(route.request().method()))return route.fallback()
    report.blocked.push([route.request().method(),new URL(route.request().url()).pathname])
    return route.abort()
  })
  page.on('response',r=>{
    const url=new URL(r.url())
    if(url.pathname==='/_image'){
      const href=new URL(url.searchParams.get('href'),origin)
      if(href.origin===origin&&href.pathname.startsWith('/_emdash/api/media/file/')&&
        [...href.searchParams.keys()].every(k=>k==='_emdash_media'))report.requests.push(url.pathname+url.search)
      report.responses.push({status:r.status(),type:r.headers()['content-type'],width:url.searchParams.get('w')})
    }
    else if(r.status()>=400)report.errors.push([url.pathname,r.status()])
  })
  page.on('pageerror',e=>report.errors.push(e.message.slice(0,120)))
  page.on('console',m=>{if(m.type()==='error')report.errors.push(m.text().split('?')[0].slice(0,105))})
  await page.goto('/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin/media')
  await page.waitForFunction(()=>[...document.images].some(img=>img.currentSrc.includes('/_image?')||img.currentSrc.includes('/_emdash/api/media/file/')))
  await page.waitForFunction(()=>{
    const photos=[...document.images].filter(n=>n.offsetWidth&&n.getBoundingClientRect().top<innerHeight)
    return photos.length>=6&&photos.every(n=>n.complete&&n.naturalWidth>0)
  })
  await page.waitForTimeout(600)
  report.displayed=await page.evaluate(()=>[...document.images].filter(n=>n.offsetWidth&&n.getBoundingClientRect().top<innerHeight).map(n=>({width:n.naturalWidth,fallback:!!n.dataset.thumbFallback,original:n.currentSrc.includes('/_emdash/api/media/file/')})))
  report.ok=!!report.responses.length&&report.responses.every(r=>r.status===200&&r.type==='image/webp')&&report.displayed.every(i=>!i.fallback)&&!report.errors.length
  assert.equal(report.blocked.length,0)
  await page.screenshot({path:dir+(report.ok?'media':'media-before')+'.jpg',quality:87,type:'jpeg',mask:[page.getByText(/^(?:Dev Admin|dev@emdash\.local)$/)]})
  console.log(report.requests[0],report.responses[0],report.responses.length,report.errors.length,report.displayed.length,report.ok)
  if(!report.ok)process.exitCode=1
}finally{
  await browser.close()
  report.end=new Date()
  writeFileSync(dir+(report.ok?'media':'media-before')+'.json',JSON.stringify(report,null,2))
}
