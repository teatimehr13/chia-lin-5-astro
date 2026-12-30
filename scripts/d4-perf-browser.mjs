import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {serve,save,read,out} from './d4-perf-build.mjs'
import paths from '../fixtures/paths.json' with {type:'json'}
import {resolve} from 'node:path'

export const targets={home:'/',list:'/products/',detail:paths.products.find(p=>p.code==='70').zh,
  category:paths.categories.find(c=>c.slug==='nervous').zh,news:'/news/',contact:'/contact/',missing:'/no-such-page/'}
export const launch=()=>chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--no-first-run']})
export async function visit(browser,server,key,width,round,mode='normal'){
  const {origin}=server,mobile=width===390
  const context=await browser.newContext({baseURL:origin,locale:'zh-TW',viewport:{width,height:mobile?844:900},
    deviceScaleFactor:mobile?2:1,isMobile:mobile,reducedMotion:'reduce',serviceWorkers:'block'})
  const errors=[],responses=new Map(),status=key==='missing'?404:200
  try{
    await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url())
      if(req.method()!=='GET'||url.origin!==origin){
        errors.push('blocked '+url.pathname)
        return route.abort()
      }
      if(mode==='replay'&&url.pathname==='/_image'){
        const bytes=server.replay.get(url.href)
        if(!bytes)errors.push('missing cached variant')
        else return route.fulfill({body:bytes,contentType:'image/webp'})
      }
      return route.continue()
    })
    const page=await context.newPage(),cdp=await context.newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.setCacheDisabled',{cacheDisabled:true})
    cdp.on('Network.responseReceived',({requestId,response,type})=>{
      const url=new URL(response.url)
      if(url.origin!==origin)return
      if(response.status>=400&&!(type==='Document'&&response.status===status))errors.push(response.status+' '+url.pathname)
      responses.set(requestId,{path:url.pathname+url.search,type,mime:response.mimeType,status:response.status})
    })
    cdp.on('Network.loadingFinished',({requestId,encodedDataLength})=>{const r=responses.get(requestId);if(r)r.bytes=encodedDataLength})
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error'&&!(status===404&&m.text().includes('404')&&m.location().url===origin+targets[key]))errors.push(m.text())})
    page.on('requestfailed',r=>errors.push(new URL(r.url()).pathname+' '+r.failure()?.errorText))
    await page.addInitScript(()=>{
      window.paint={paints:[],shifts:[],long:[],cls:0}
      const label=el=>el?[el.tagName,el.id,el.className,el.parentElement?.className].join(' '):''
      new PerformanceObserver(l=>l.getEntries().forEach(e=>window.paint.paints.push({at:e.startTime,size:e.size,element:label(e.element),src:e.url.slice(location.origin.length)}))).observe({type:'largest-contentful-paint',buffered:true})
      new PerformanceObserver(l=>l.getEntries().forEach(e=>{
        if(e.hadRecentInput)return
        window.paint.cls+=e.value
        window.paint.shifts.push({at:e.startTime,v:e.value,source:e.sources.map(s=>label(s.node))})
      })).observe({type:'layout-shift',buffered:true})
      new PerformanceObserver(l=>l.getEntries().forEach(e=>window.paint.long.push([e.startTime,e.duration]))).observe({type:'longtask',buffered:true})
    })
    const start=new Date()
    const response=await page.goto(targets[key],{waitUntil:'load',timeout:30000})
    assert.equal(response.status(),status)
    await page.evaluate(async()=>{
      await document.fonts.ready
      await Promise.all(Array.from(document.images).filter(i=>i.offsetWidth&&i.getBoundingClientRect().top<innerHeight).map(i=>i.decode().catch(()=>{})))
    })
    await page.waitForTimeout(650)
    const metrics=await page.evaluate(()=>{
      const n=performance.getEntriesByType('navigation')[0]
      return {...window.paint,lcp:window.paint.paints.at(-1)?.at,ttfb:n.responseStart,html:n.encodedBodySize,load:n.loadEventEnd,
        fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime,overflow:document.documentElement.scrollWidth-innerWidth,
        ready:!!window.ChiaCatalog,times:performance.getEntriesByType('resource').map(r=>({path:r.name.slice(location.origin.length),
          at:r.startTime,first:r.responseStart,end:r.responseEnd,body:r.encodedBodySize,blocking:r.renderBlockingStatus}))}
    })
    const resources=[...responses.values()]
    const sum=rows=>rows.reduce((s,r)=>s+(r.bytes||0),0)
    const imgs=resources.filter(r=>r.mime.startsWith('image/'))
    const fonts=resources.filter(r=>r.type==='Font')
    const row={start,mode,key,width,round,fonts:fonts.length,fontBytes:sum(fonts),...metrics,requests:resources.length,bytes:sum(resources),images:imgs.length,imageBytes:sum(imgs),resources,errors}
    if(mode==='normal'&&round===0&&['home','list','detail'].includes(key))
      await page.screenshot({path:resolve(out,server.version+'-'+key+'-'+width+'.png'),scale:'css'})
    console.log(server.version,mode,width,key,Math.round(row.ttfb),Math.round(row.fcp),Math.round(row.lcp),row.paints.at(-1)?.element,row.cls,errors)
    return row
  }finally{await context.close()}
}
async function run(pilot){
  const browser=await launch(),servers=[],visits=[]
  const data={start:new Date(),browser:browser.version(),visits,complete:false}
  const persist=()=>save(pilot?'pilot':'browser',data)
  try{
    for(const version of pilot?['previous']:['previous','current']){
      const server=await serve(version)
      servers.push(server)
      server.version=version
      data[version]=server.data
      for(const path of Object.values(targets)){
        const r=await fetch(server.origin+path,{redirect:'error'})
        assert.equal(r.status,path===targets.missing?404:200)
        await r.arrayBuffer()
      }
    }
    for(let round=0;round<(pilot?1:3);round++)for(const width of [1440,390])for(const [i,key] of Object.keys(targets).entries()){
      for(const server of (round+i+(width===390?1:0))%2?[...servers].reverse():servers){
        const row=await visit(browser,server,key,width,round)
        visits.push({...row,version:server.version})
        persist()
      }
    }
    if(process.argv.includes('--replay')){
      const server=servers[0]
      server.replay=new Map()
      for(const v of visits.filter(v=>v.version===server.version&&v.width===390&&['list','detail','home'].includes(v.key))){
        for(const {path} of v.resources.filter(r=>r.path.startsWith('/_image?'))){
          const url=server.origin+path
          if(server.replay.has(url))continue
          const r=await fetch(url,{redirect:'error'})
          assert.equal(r.status,200)
          server.replay.set(url,Buffer.from(await r.arrayBuffer()))
        }
      }
      for(let round=0;round<3;round++)for(const key of ['home','list','detail'])for(const mode of round%2?['replay','control']:['control','replay']){
        visits.push({...await visit(browser,server,key,390,round,mode),version:server.version})
        persist()
      }
    }
    for(const row of visits){
      assert.ok(row.ready&&row.lcp>0&&row.fcp>0&&row.html>0)
      assert.equal(row.overflow,0)
      assert.deepEqual(row.errors,[])
      assert.ok(!row.resources.some(r=>/^\/(?:api\/catalogue\.json|_emdash\/api\/media\/file)/.test(r.path)))
    }
    data.complete=true
  }finally{
    data.finish=new Date()
    persist()
    await browser.close()
    for(const server of servers)await server.close()
  }
}
if(import.meta.main)await run(process.argv.includes('--pilot'))
