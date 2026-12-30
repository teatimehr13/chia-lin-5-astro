import {origin,endUser,out} from './p6a-client.mjs'
import {chromium} from 'playwright'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'

const audit={at:Date.now(),rows:[],complete:false}
let browser,stage='session',order
try{
  assert.equal(process.argv.length,2)
  const {protect}=await endUser()
  stage='browser'
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']})
  for(const width of [1440,390]){
    const en=width===390,list=en?'/en/products/':'/products/',peer=en?'/products/':'/en/products/'
    const row={width,requests:0,blocked:0,errors:0,http:[]}
    audit.rows.push(row)
    const context=await browser.newContext({viewport:{width,height:en?844:900},isMobile:en,hasTouch:en,
      serviceWorkers:'block',acceptDownloads:false,locale:'zh-TW',reducedMotion:'reduce'})
    await protect(context)
    // Last registered first. Only qualifying requests reach the protected handler.
    await context.route('**/*',route=>{
      const req=route.request(),u=new URL(req.url())
      const allowed=/^\/(?:en\/)?(?:products\/(?:trial-category-\d{3}\/)?|index\.json)$/.test(u.pathname)
        || /^\/(?:mix|_astro|optimized|_emdash\/api\/media\/file)\//.test(u.pathname)
        || ['/_image','/api/catalogue.json'].includes(u.pathname)
      if(!allowed||u.origin!==origin||u.username||u.password||!['GET','HEAD'].includes(req.method())||row.requests>=60){
        row.blocked++
        return route.abort()
      }
      row.requests++
      return route.fallback()
    })
    const p=await context.newPage()
    p.setDefaultTimeout(15000)
    p.on('pageerror',()=>row.errors++)
    p.on('response',res=>{if(res.status()>=300)row.http.push(res.status())})
    const go=async(path,lang)=>{
      const r=await p.goto(origin+path,{timeout:55000})
      assert(r.status()===200&&p.url()===origin+path)
      await p.waitForFunction(()=>!!(window.ChiaCatalog&&document.querySelector('#query')?.oninput))
      assert.equal(await p.locator('html').getAttribute('lang'),lang)
      assert.match(await p.locator('meta[name=robots]').getAttribute('content'),/noindex/)
    }
    const codes=()=>p.locator('#results article').evaluateAll(rows=>rows.map(r=>r.dataset.code))
    stage='listing'
    await go(list,en?'en':'zh-TW')
    stage='index'
    const index=await p.evaluate(async path=>{
      const r=await fetch(path,{method:'GET',redirect:'error',cache:'no-store'})
      if(!r.ok)throw Error()
      return (await r.json()).map(x=>x.code)
    },en?'/en/index.json':'/index.json')
    row.items=index.length
    const expected=Array.from({length:175},(_,i)=>'TRIAL-'+String(i+1).padStart(3,'0'))
    assert.deepEqual(index.filter(code=>/^TRIAL-\d{3}$/.test(code)),expected)
    assert.deepEqual(await codes(),index.slice(0,12))
    if(order)assert.deepEqual(index,order)
    order=index
    row.indexOrder=true
    stage='sort'
    await p.locator('#order').selectOption('oldest')
    assert.deepEqual(await codes(),index.slice(-12).reverse())
    await p.locator('#order').selectOption('default')
    assert.deepEqual(await codes(),index.slice(0,12))
    row.sort=true
    stage='search'
    await p.locator('#query').fill('TRIAL-175')
    assert.deepEqual(await codes(),['TRIAL-175'])
    await p.locator('#query').fill('')
    row.search=true
    stage='category'
    for(const n of ['001','008','038']){
      const slug='trial-category-'+n,top=n==='001'
      if(en)await p.locator(top?'#group':'#subgroup').selectOption(slug)
      else await p.locator('#categories [data-'+(top?'category':'subgroup')+'="'+slug+'"]').click()
      assert.equal(p.url(),origin+list+slug+'/')
    }
    const selected=await codes()
    assert(selected.includes('TRIAL-038'))
    row.categoryItems=selected.length
    stage='switch'
    const dest=peer+'trial-category-038/'
    assert.equal(await p.locator('a[data-switch]:not([hidden])').first().evaluate(a=>a.href),origin+dest)
    await go(dest,en?'zh-TW':'en')
    assert.deepEqual(await codes(),selected)
    row.languageSwitch=true
    await p.waitForLoadState('networkidle')
    await context.close()
    stage='boundary'
    assert(!row.blocked&&!row.errors&&!row.http.length&&row.requests<=60)
    console.log('checked',width,row.requests)
  }
  audit.complete=true
}catch{
  audit.failedAt=stage
  process.exitCode=1
}finally{
  await browser?.close().catch(()=>{})
  audit.end=Date.now()
  writeFileSync(join(out,'view-check-'+audit.at+'.json'),JSON.stringify(audit,null,2)+'\n',{flag:'wx'})
  console.log(audit)
}
