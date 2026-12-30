// Read production-mode rendering and permissions in a one-use loopback copy.
// Known synthetic headers activate the counters only in a disposable local build.
import {makeFour} from './four-lab.mjs'
import {astro,digest,root} from './runtime.mjs'
import {localBrowser} from './browser.mjs'
import {fingerprint} from './d1-independent.mjs'
import {variant} from '../src/images/pictures.ts'
import paths from '../fixtures/paths.json' with {type:'json'}
import {mkdirSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
const port=4715,origin='http://localhost:'+port
const p=makeFour('release',port)
const dir=resolve(root,'evidence/5/production-'+p.id)
mkdirSync(dir)
const report={at:new Date(),id:p.id,source:fingerprint(p.dir),complete:false,metrics:{},checks:{},pages:[],errors:[]}
const save=()=>writeFileSync(resolve(dir,'summary.json'),JSON.stringify(report,null,2))
save()
const product=paths.products.find(p=>p.code==='70'), category=paths.categories.find(p=>p.slug==='nervous')
const samples={home:'/',list:'/products/',detail:product.zh,contact:'/contact/',enDetail:product.en,category:category.zh,news:'/news/',index:'/index.json',enIndex:'/en/index.json',sitemap:'/sitemap.xml'}
async function check(name,path,status=200,post,headers={}){
  assert.equal(new URL(path,origin).origin,origin)
  const r=await fetch(origin+path,{headers:{'x-lab-probe':'local',...headers,...post&&{origin,'Content-Type':'application/json'}},
    ...post&&{method:'POST',body:JSON.stringify(post)},redirect:'manual',signal:AbortSignal.timeout(30000)})
  const bytes=Buffer.from(await r.arrayBuffer())
  const cache=r.headers.get('cache-control')
  const noindex=r.headers.get('x-robots-tag')?.includes('noindex')
  const counts=JSON.parse(r.headers.get('x-lab-d1')||'null')
  report.checks[name]={status:r.status,noindex,cache,bytes:bytes.length}
  if(counts) report.metrics[name]={...counts,storage:JSON.parse(r.headers.get('x-lab-storage'))}
  save()
  assert.equal(r.status,status,name)
  assert.ok(noindex,name)
  assert.ok(cache?.includes('no-store'),name)
  if(Object.hasOwn(samples,name)) assert.ok(counts?.queries && !counts.written && !counts.missing,name)
  return bytes
}
let server,browser
try {
  report.build=await astro(p,'build')
  server=await astro(p,'preview',port)
  const data={}
  for(const [name,path] of Object.entries(samples)) data[name]=await check(name,path)
  assert.equal(JSON.parse(data.index).length,176)
  assert.equal(JSON.parse(data.enIndex).length,175)
  assert.equal(data.sitemap.toString().split('<loc>').length-1,466)
  const first=JSON.parse(await check('lookup','/api/catalogue.json',200,{lang:'zh',codes:['70']}))[0]
  const {productId,selectionVersion,wpId,code}=first
  await check('quote','/api/inquiry/',200,{lang:'zh',nonce:'local',consent:true,website:'',items:[{productId,selectionVersion,wpId,code,qty:1}]})
  await check('unconfigured','/api/inquiry-send/',503,{})
  await check('dev','/_emdash/api/auth/dev-bypass',403)
  await check('setup','/_emdash/api/setup/status',403)
  await check('admin','/_emdash/admin/',302)
  await check('offlineIndex','/index.json',503,undefined,{'x-lab-offline':'local'})
  await check('offlineHTML','/products/',503,undefined,{'x-lab-offline':'local'})
  await check('original',first.photo)
  await check('card',variant(first.photo,240,85))
  await check('invalid','/_image?href=invalid',400)
  await check('unknown','/not-a-page/',404)
  const sum=keys=>keys.reduce((total,key)=>total+report.metrics[key].read,0)
  report.sixSteps=sum(['home','list','detail','contact','lookup','quote'])
  const session=await localBrowser(origin)
  browser=session.browser
  const {page,context}=session
  report.chrome=browser.version()
  await page.emulateMedia({reducedMotion:'reduce'})
  await context.addInitScript(()=>{
    window.cspErrors=[]
    addEventListener('securitypolicyviolation',e=>window.cspErrors.push(e.effectiveDirective))
  })
  const broken=report.errors
  page.on('pageerror',e=>broken.push(e.name))
  page.on('response',r=>{if(r.status()>=400&&!r.url().includes('not-a-page'))broken.push([r.status(),new URL(r.url()).pathname])})
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:width===390?844:900})
    for (const [name,path] of Object.entries({...samples,en:'/en/',enContact:'/en/contact-us/',privacy:'/privacy-policy/',missing:'/not-a-page/'})){
      if(['index','enIndex','sitemap'].includes(name))continue
      const response=await page.goto(path,{waitUntil:'load',timeout:45000})
      await page.evaluate(()=>document.fonts.ready)
      await page.waitForTimeout(350)
      const row=await page.evaluate(()=>({
        title:!!document.title,extra:document.documentElement.scrollWidth-innerWidth,
        csp:window.cspErrors,loaded:!!window.ChiaWP,media:[...document.images].filter(el=>{
          const b=el.getBoundingClientRect()
          return b.height>0&&b.width>0&&b.bottom>0&&b.top<innerHeight
        }).map(el=>el.naturalWidth)
      }))
      report.pages.push({name,width,status:response.status(),...row})
      if (!row.loaded || !row.title || row.extra>1 || row.csp.length || row.media.includes(0) ||
        !response.headers()['content-security-policy']?.includes('nonce-') || response.status()!==(name==='missing'?404:200))broken.push([name,width,'page'])
      await page.screenshot({path:resolve(dir,name+'-'+width+'.jpg'),type:'jpeg',quality:88,animations:'disabled'})
      save()
    }
  }
  assert.deepEqual(broken,[])
  assert.equal(digest(p.dir),report.build)
  report.complete=true
} finally {
  await browser?.close()
  await server?.close()
  report.end=new Date()
  report.matchesCurrent=JSON.stringify(fingerprint(root))===JSON.stringify(report.source)
  save()
  console.log(p.id,report.complete,report.matchesCurrent,report.sixSteps,report.metrics.card,report.errors.slice(0,5))
}
