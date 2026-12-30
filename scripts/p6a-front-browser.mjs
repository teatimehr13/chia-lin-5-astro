import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'

export async function inspect({report,folder,call,save}){
  const {origin}=report
  const browser=await chromium.launch({channel:'chrome',headless:true,args:[
    '--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking','--disable-component-update','--disable-sync'
  ]})
  report.browser=browser.version()
  const samples=report.samples=[],errors=report.errors=[],actions=report.actions=[]
  report.boundary={denied:0,requests:0,websockets:0}
  async function open(width){
    const mobile=width<600
    const ctx=await browser.newContext({locale:'zh-TW',timezoneId:'Asia/Taipei',viewport:{width,height:mobile?844:900},
      serviceWorkers:'block',isMobile:mobile,hasTouch:mobile,deviceScaleFactor:mobile?3:1})
    const requests=[]
    await ctx.routeWebSocket('**/*',socket=>{report.boundary.websockets++;socket.close()})
    await ctx.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url()),path=u.pathname+u.search
      if(u.origin!==origin||!['HEAD','GET'].includes(req.method())){
        report.boundary.denied++
        return route.abort()
      }
      try{
        const h=await req.allHeaders()
        delete h['accept-encoding']
        h['cf-connecting-ip']='192.0.2.71'
        const res=await call(path,{method:req.method(),headers:h})
        const headers=Object.fromEntries(res.headers)
        for(const k of ['content-encoding','transfer-encoding','content-length'])delete headers[k]
        const body=Buffer.from(await res.arrayBuffer())
        requests.push({path,status:res.status,type:req.resourceType(),bodyBytes:body.length,
          robots:headers['x-robots-tag'],cache:headers['cache-control']})
        report.boundary.requests++
        if(res.status!==200||!headers['x-robots-tag']?.includes('noindex'))errors.push({path,status:res.status,robots:headers['x-robots-tag']})
        await route.fulfill({status:res.status,headers,body})
      }catch(e){
        errors.push({path,kind:e.name})
        await route.abort().catch(()=>{})
      }
    })
    await ctx.addInitScript(()=>{
      window.vitals={lcp:null,cls:0}
      let start=0,last=0,sum=0
      new PerformanceObserver(list=>{
        for(const e of list.getEntries())window.vitals.lcp=e.startTime
      }).observe({type:'largest-contentful-paint',buffered:true})
      new PerformanceObserver(list=>{
        for(const e of list.getEntries()){
          if(e.hadRecentInput)continue
          if(e.startTime-last>1000||e.startTime-start>5000||!sum){start=e.startTime;sum=0}
          sum+=e.value
          last=e.startTime
          window.vitals.cls=Math.max(window.vitals.cls,sum)
        }
      }).observe({type:'layout-shift',buffered:true})
    })
    const page=await ctx.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror',e=>errors.push({kind:e.name,text:e.message.slice(0,150)}))
    page.on('console',e=>{if(e.type()==='error')errors.push({kind:'console',text:e.text().slice(0,150)})})
    return {ctx,page,requests}
  }
  const ready=page=>page.waitForFunction(()=>!!(window.ChiaCatalog&&document.querySelector('#query')?.oninput))
  const shot=(page,name)=>page.screenshot({path:resolve(folder,name+'.jpg'),quality:88,animations:'disabled',scale:'css'})
  const pages={home:'/',list:'/products/',detail:'/drug/trial-product-001/',english:'/en/products/',news:'/en/latest-news/',contact:'/contact/'}
  try{
    for(let trial=1;trial<=3;trial++)for(const width of [1440,390])for(const [label,path] of Object.entries(pages)){
      const {ctx,page,requests}=await open(width)
      try{
        await page.goto(origin+path)
        if(path.includes('/products/'))await ready(page)
        await page.evaluate(()=>document.fonts.ready)
        await page.waitForLoadState('networkidle')
        await page.waitForTimeout(250)
        const stats=await page.evaluate(()=>{
          const nav=performance.getEntriesByType('navigation')[0]
          return {...window.vitals,ttfb:Math.round(nav.responseStart),load:Math.round(nav.loadEventEnd),
            overflow:document.documentElement.scrollWidth-innerWidth,lang:document.documentElement.lang,
            canonical:document.querySelector('link[rel="canonical"]')?.href,
            og:document.querySelector('meta[property="og:url"]')?.content,robots:document.querySelector('meta[name="robots"]')?.content,
            broken:[...document.images].filter(i=>i.currentSrc&&i.complete&&!i.naturalWidth).map(i=>i.currentSrc),
            visible:[...document.images].filter(i=>i.currentSrc&&i.getBoundingClientRect().top<innerHeight&&i.getBoundingClientRect().bottom>0&&i.getBoundingClientRect().width).length}
        })
        const sum=rows=>rows.reduce((n,r)=>n+r.bodyBytes,0)
        const sample={trial,width,label,path,...stats,count:requests.length,bytes:sum(requests),
          images:sum(requests.filter(r=>r.type==='image')),resources:trial===1?[...requests]:undefined}
        samples.push(sample)
        console.log(width,label,stats.lcp,stats.cls,sample.bytes,stats.overflow,stats.broken.length)
        if(trial===1)await shot(page,label+'-'+width)
        save()
        assert.equal(stats.canonical,origin+path)
        assert.equal(stats.og,stats.canonical)
        assert.match(stats.robots,/noindex/)
        assert.equal(stats.overflow,0)
        assert.deepEqual(stats.broken,[])
        if(trial===1){
          await page.evaluate(async()=>{
            for(const i of document.images)if(i.getAttribute('src'))i.loading='eager'
            await Promise.all([...document.images].filter(i=>i.getAttribute('src')).map(i=>i.decode().catch(()=>null)))
          })
          sample.afterLazy=await page.evaluate(()=>({total:document.images.length,failed:[...document.images].filter(i=>i.currentSrc&&!i.naturalWidth).map(i=>i.currentSrc)}))
          assert.deepEqual(sample.afterLazy.failed,[])
        }
      }finally{await ctx.close()}
    }
    for(const width of [1440,390]){
      const {ctx,page}=await open(width)
      try{
        const en=width===390,base=en?'/en':'',list=base+'/products/'
        const check=async(label,path)=>{
          await ready(page)
          const row=await page.evaluate(()=>({
            url:location.href,canonical:document.querySelector('link[rel=canonical]').href,
            robots:document.querySelector('meta[name=robots]').content,
            peer:document.querySelector('a[data-switch]:not([hidden])').href,
            codes:[...document.querySelectorAll('#results article')].map(el=>el.dataset.code),
            overflow:document.documentElement.scrollWidth-innerWidth
          }))
          actions.push({width,label,...row})
          save()
          assert.equal(row.url,origin+path)
          assert.equal(row.canonical,row.url)
          assert.match(row.robots,/noindex/)
          assert.equal(row.overflow,0)
          return row
        }
        await page.goto(origin+list)
        assert.equal((await check('start',list)).codes.length,12)
        await page.locator('#pages [data-pg="2"]').first().click()
        assert.equal((await check('page2',list+'?catalog_page=2')).codes[0],'TRIAL-013')
        await page.locator('#query').fill('TRIAL-175')
        assert.deepEqual((await check('search',list+'?q=TRIAL-175')).codes,['TRIAL-175'])
        await page.reload()
        assert.deepEqual((await check('reload',list+'?q=TRIAL-175')).codes,['TRIAL-175'])
        await page.locator('#query').fill('missing999')
        assert.deepEqual((await check('empty',list+'?q=missing999')).codes,[])
        await page.goto(origin+list)
        await ready(page)
        for(const n of ['001','008','038']){
          const slug='trial-category-'+n,parent=n==='001'
          if(en)await page.locator(parent?'#group':'#subgroup').selectOption(slug)
          else await page.locator('#categories [data-'+(parent?'category':'subgroup')+'="'+slug+'"]').click()
          const row=await check(slug,list+slug+'/')
          if(n==='038'){
            assert(row.codes.includes('TRIAL-038'))
            await page.locator('#results article').first().scrollIntoViewIfNeeded()
            await page.evaluate(()=>document.fonts.ready)
            await shot(page,'category-'+width)
            await page.goto(row.peer)
            const peer=await check('switch',(en?'':'/en')+'/products/'+slug+'/')
            assert.deepEqual(peer.codes,row.codes)
          }
        }
      }finally{await ctx.close()}
    }
    assert.equal(report.boundary.denied,0)
    assert.equal(report.boundary.websockets,0)
    assert.deepEqual(errors,[])
    assert(samples.every(s=>s.lcp>0))
    report.medians=[]
    for(const width of [1440,390])for(const label of Object.keys(pages)){
      const rows=samples.filter(s=>s.width===width&&s.label===label)
      const med=k=>rows.map(s=>s[k]).sort((a,b)=>a-b)[1]
      report.medians.push({width,label,...Object.fromEntries(['count','bytes','images','ttfb','load','lcp','cls'].map(k=>[k,med(k)]))})
    }
  }finally{await browser.close()}
}
