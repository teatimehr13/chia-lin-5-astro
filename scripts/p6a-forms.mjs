// Local full-browser UI. Require a random synthetic gate cookie on all requests,
// including POST. Nothing is sent to workers.dev, Access, Turnstile or delivery services.
import {rehearsal} from './p6a-lab.mjs'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomBytes,createHash} from 'node:crypto'
import assert from 'node:assert/strict'

const types={css:'text/css',js:'text/javascript',svg:'image/svg+xml',png:'image/png',ico:'image/x-icon',jpg:'image/jpeg',webp:'image/webp',woff2:'font/woff2'}
async function more({browser,mf,origin,dir,manifest,report,db}){
  report.forms={runner:createHash('sha256').update(readFileSync(import.meta.filename)).digest('hex'),simulatedGate:true,network:0,denials:0,requests:0,posts:[],cases:[]}
  const audit=report.forms
  const marker=randomBytes(16).toString('hex')
  for(const [lang,selected] of [['zh',true],['en',false],['zh',false],['en',true]]){
    const isPhone=lang==='en'
    const ctx=await browser.newContext({serviceWorkers:'block',baseURL:origin,viewport:isPhone?{width:390,height:844}:{width:1440,height:900},
      isMobile:isPhone,hasTouch:isPhone,locale:isPhone?'en':'zh-TW',reducedMotion:'reduce'})
    try{
      await ctx.addCookies([{name:'trial-gate',value:marker,url:origin+'/',secure:true,httpOnly:true,sameSite:'Lax'}])
      await ctx.routeWebSocket('**/*',ws=>{audit.network++;ws.close()})
      await ctx.route('**/*',async route=>{
        const req=route.request(), url=new URL(req.url()), headers=await req.allHeaders()
        if(url.origin!==origin){audit.network++;return route.abort()}
        if(!headers.cookie?.split('; ').includes('trial-gate='+marker)){audit.denials++;return route.fulfill({status:403,body:''})}
        audit.requests++
        const staticPath='workers/default/assets'+url.pathname
        if(Object.hasOwn(manifest,staticPath))return route.fulfill({contentType:types[url.pathname.split('.').at(-1)],body:readFileSync(join(dir,staticPath))})
        delete headers['accept-encoding']
        delete headers.cookie
        const res=await mf.dispatchFetch(url.href,{method:req.method(),headers,body:req.postDataBuffer()??undefined,redirect:'manual'})
        if(req.method()==='POST')audit.posts.push({path:url.pathname,status:res.status})
        const fields=Object.fromEntries(res.headers)
        for(const key of ['content-length','content-encoding','transfer-encoding','set-cookie'])delete fields[key]
        return route.fulfill({status:res.status,headers:fields,body:Buffer.from(await res.arrayBuffer())})
      })
      const p=await ctx.newPage()
      p.setDefaultTimeout(8500)
      if(selected){
        await p.goto((isPhone?'/en':'')+'/drug/trial-product-001/')
        await p.locator('.product-actions [data-pick]').click()
        await p.waitForFunction(()=>!!sessionStorage.getItem('chia-lin.preview.inquiry.v2')?.includes('TRIAL-001'))
      }
      await p.goto(isPhone?'/en/contact-us/':'/contact/')
      await p.waitForSelector('#request[data-mode=mock]')
      if(selected)await p.waitForSelector('#iq-rows li')
      assert.equal(await p.locator('#iq-rows li').count(),selected?1:0)
      const inputs={company:'Test',name:'Trial',phone:'00000000',email:'form-'+lang+'@example.invalid',message:'Synthetic only'}
      for(const [name,value] of Object.entries(inputs))await p.locator('#request [name="'+name+'"]').fill(value)
      await p.locator('#iq-consent').check()
      await p.locator('#request [type=submit]').click()
      await p.waitForSelector('#iq-preview:not([hidden])')
      await p.locator('#iq-simulate').click()
      await p.waitForFunction(()=>/模擬受理成功|Simulation successful/.test(document.querySelector('#iq-status')?.textContent))
      audit.cases.push({lang,selected,mock:true})
    }finally{await ctx.close()}
  }
  assert.equal(audit.network,0)
  assert.equal(audit.denials,0)
  for(const path of ['/api/inquiry/','/api/inquiry-send/'])assert.equal(audit.posts.filter(p=>p.path===path&&p.status===200).length,4)
  assert.equal(await db.prepare("SELECT count(*) n FROM chia_inquiry WHERE email='accepted' AND line='accepted'").first('n'),8)
}
try{await rehearsal(process.argv[2],{port:4859,more})}
catch(e){console.error('Browser test stopped',e.name,e.code,e.stack?.match(/p6a-(?:forms|lab)\.mjs:\d+:\d+/)?.[0]);process.exitCode=1}
