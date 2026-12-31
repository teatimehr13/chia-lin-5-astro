import {makeFour} from './four-lab.mjs'
import {astro,root} from './runtime.mjs'
import {databaseFile} from './d1-install.mjs'
import {DatabaseSync} from 'node:sqlite'
import {chromium} from 'playwright'
import {mkdirSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'

const port=4750
const origin='http://localhost:'+port
const out=resolve(root,process.argv.includes('--local')?'.local/inquiry-browser-'+Date.now():'evidence/5/inquiry-browser')
mkdirSync(out,{recursive:true})
process.env.CHIA_TEST_INQUIRY='1'
assert.ok(!process.env.CHIA_SITE_URL)
const project=makeFour('inquiry',port)
const evidence={started:new Date().toISOString(),lab:project.id,origin,checks:[],external:0,errors:[],simulations:0}
const pass=check=>{ evidence.checks.push(check); console.log(check) }
const server=await astro(project,'dev',port)
let browser
try {
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking']})
  evidence.chrome=browser.version()
  const ctx=await browser.newContext({baseURL:origin,locale:'zh-TW',reducedMotion:'reduce',serviceWorkers:'block'})
  let fail=false
  await ctx.route('**/*',route=>{
    const req=route.request(), url=new URL(req.url())
    if (url.origin!==origin) { evidence.external++; return route.abort() }
    if (req.method()==='GET' || req.method()==='HEAD') return route.continue()
    if (req.method()==='POST' && ['/api/catalogue.json','/api/inquiry/'].includes(url.pathname)){
      assert.ok(!req.postData().includes('mock-only'))
      return route.continue()
    }
    if (req.method()==='POST' && url.pathname==='/api/inquiry-send/' && !url.search) {
      assert.equal(req.postDataJSON().token,'local-test')
      evidence.simulations++
      if (fail) return route.fulfill({status:502,json:{code:'unknown',mock:true,success:false}})
      return route.continue()
    }
    evidence.errors.push('unexpected write')
    return route.abort()
  })
  const page=await ctx.newPage()
  page.setDefaultTimeout(15000)
  page.setDefaultNavigationTimeout(60000)
  page.on('pageerror',e=>evidence.errors.push(e.name))
  const el=selector=>page.locator(selector)
  const field=name=>el('#request [name="'+name+'"]')
  async function open(path,width){
    await page.setViewportSize({width,height:width<600?844:960})
    const res=await page.goto(path)
    assert.equal(res.status(),200)
    assert.equal(await el('#request').getAttribute('data-mode'),'mock')
    await el('#iq-simulate:enabled').waitFor()
  }
  async function fill(){
    for(const [key,value] of Object.entries({name:'QA mock-only',phone:'00000000',email:'mock-only@example.invalid',message:'Test in local lab only'})) await field(key).fill(value)
    await field('consent').check()
  }
  async function capture(name){
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    const area=el('.iq-end')
    await area.evaluate(el=>el.scrollIntoView({behavior:'instant',block:'center'}))
    await area.screenshot({path:resolve(out,name+'.png'),animations:'disabled'})
  }
  await open('/contact/',1440)
  await el('#iq-simulate').click()
  assert.equal(await field('name').getAttribute('aria-invalid'),'true')
  assert.equal(evidence.simulations,0)
  await fill()
  await el('#request [type=submit]').click()
  await el('#iq-preview').waitFor()
  assert.equal(evidence.simulations,0)
  pass('Required fields and legacy local preview do not send contact fields')
  fail=true
  await el('#iq-simulate').click()
  await el('#iq-status.invalid').waitFor()
  assert.match(await el('#iq-status').textContent(),/無法確認/)
  assert.equal(await field('name').inputValue(),'QA mock-only')
  await capture('uncertain-zh')
  pass('Simulated ambiguous response retains input and displays recovery advice')
  fail=false
  await el('#iq-simulate').click()
  await page.waitForFunction(()=>document.querySelector('#iq-status').textContent.includes('編號'))
  const success=await el('#iq-status').textContent()
  assert.match(success,/CL-\d{8}-\d{3,}/)
  await capture('contact-zh')
  await el('#iq-simulate').click()
  await page.waitForFunction(()=>document.querySelector('#iq-status').textContent.includes('編號'))
  assert.equal(await el('#iq-status').textContent(),success)
  pass('Local contact and replay return same D1 receipt')
  const lookup=await fetch(origin+'/api/catalogue.json?lang=en&code=81')
  const [card]=await lookup.json()
  assert.equal(card.code,'81')
  await open('/en/contact-us/#clq='+[card.code,2,card.productId,card.selectionVersion].join(':'),320)
  assert.equal(await el('#iq-rows li').count(),1)
  await fill()
  await el('#iq-simulate').click()
  await page.waitForFunction(()=>document.querySelector('#iq-status').textContent.includes('Reference'))
  await capture('product-en-320')
  assert.equal(await page.evaluate(()=>JSON.stringify([sessionStorage,localStorage,location.href]).includes('mock-only')),false)
  pass('English product selection at 320px, no contact fields in storage or URL')
  const contact={company:'',name:'QA mock-only',phone:'00000000',email:'other@example.invalid',message:'Parallel synthetic test'}
  const {code,productId,selectionVersion,wpId}=card
  const body={kind:'products',lang:'en',consent:true,website:'',items:[{code,productId,selectionVersion,wpId,qty:1}],contact,token:'local-test'}
  const post=data=>fetch(origin+'/api/inquiry-send/',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(data),redirect:'error'})
  const old=await post({...body,items:[{...body.items[0],selectionVersion:'0'.repeat(32)}]})
  assert.equal(old.status,422)
  const parallel=await Promise.all(Array.from({length:4},()=>post(body)))
  const replies=await Promise.all(parallel.map(r=>r.json()))
  assert.ok(parallel.some(r=>r.ok))
  assert.ok(parallel.every(r=>[200,409].includes(r.status)&&r.headers.get('cache-control')?.includes('no-store')))
  assert.equal(new Set(replies.map(r=>r.receipt)).size,1)
  evidence.parallel=parallel.map(r=>r.status)
  assert.equal((await post(body)).status,429)
  pass('Stale version rejected, 4 concurrent attempts share receipt and subsequent email throttle applies')
  // Browser-only live-mode fixture. Override the local mock page and intercept
  // every submission. Do not enable live mode on the server or load third-party JS.
  const ui=await ctx.newPage()
  ui.setDefaultTimeout(12000)
  ui.on('pageerror',e=>evidence.errors.push(e.name))
  await ui.route(origin+'/contact/',async route=>{
    const response=await route.fetch()
    const html=(await response.text()).replace('data-mode="mock"','data-mode="live"')
      .replace('<div class="iq-end">','<div class="iq-end"><div id="iq-challenge" data-key="test" hidden></div>')
    await route.fulfill({response,body:html})
  })
  await ui.addInitScript(()=>{
    let widget
    window.turnstile={
      render(el,opts){widget=opts;el.dataset.size=opts.size;opts.callback('first-test');return 'fixture'},
      remove(){widget=null},reset(){widget.callback('second-test')}
    }
  })
  const tokens=[]
  await ui.route(origin+'/api/inquiry-send/',route=>{
    tokens.push(route.request().postDataJSON().token)
    const ok=tokens.length===2
    return route.fulfill({status:ok?200:502,json:{success:ok,mock:false,code:ok?'accepted':'unknown',receipt:'CL-20261231-001'}})
  })
  await ui.setViewportSize({width:320,height:844})
  await ui.goto('/contact/')
  const send=ui.locator('#request [type=submit]')
  await ui.locator('#request [type=submit]:enabled').waitFor()
  for(const [key,value] of Object.entries(contact)) await ui.locator('#request [name="'+key+'"]').fill(value)
  await ui.locator('#iq-consent').check()
  assert.equal(await ui.locator('#iq-challenge').getAttribute('data-size'),'compact')
  await send.click()
  await ui.locator('#iq-status.invalid').waitFor()
  assert.equal(await ui.locator('#iq-note').inputValue(),contact.message)
  await send.click()
  await ui.locator('#iq-complete').waitFor()
  assert.equal(await ui.locator('#iq-complete h1').innerText(),'表單已送出。')
  assert.equal(await ui.locator('#iq-complete p').innerText(),'感謝您的來信，我們會盡快與您聯繫。')
  assert.equal(await ui.locator('#iq-note').inputValue(),'')
  assert.equal(await ui.locator('#iq-consent').isChecked(),false)
  assert.deepEqual(tokens,['first-test','second-test'])
  pass('Browser fixture only, live form compact widget, fresh token retry and clearing after accepted response')
  assert.equal(evidence.external,0)
  assert.deepEqual(evidence.errors,[])
  evidence.server=server.flags()
} finally {
  await browser?.close()
  await server.close()
}
// On Windows workerd can still be closing the lab WAL just after server.close().
let file
for(let attempt=0; ;attempt++){
  try {file=databaseFile(project);break}
  catch(error){
    if(process.platform!=='win32'||error.errcode!==1546||attempt>=3)throw error
    await new Promise(resolve=>setTimeout(resolve,500))
  }
}
const db=new DatabaseSync(file,{readOnly:true})
try {
  const statuses=db.prepare('SELECT email,line,attempts FROM chia_inquiry').all()
  assert.equal(statuses.length,3)
  assert.ok(statuses.every(r=>r.attempts===1&&r.email==='accepted'&&r.line==='accepted'))
  evidence.statuses=statuses
  pass('Stopped isolated D1 confirms 3 independent accepted submissions, no duplicate attempt')
} finally { db.close() }
evidence.finished=new Date().toISOString()
writeFileSync(resolve(out,'run.json'),JSON.stringify(evidence,null,2)+'\n')
