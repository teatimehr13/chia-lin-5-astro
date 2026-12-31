// Run the clean HTTPS Worker with live code paths, synthetic bindings, and an
// in-process service for ALL egress. Never connect to a provider or accept a URL.
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {makeFour} from './four-lab.mjs'
import {root} from './runtime.mjs'
import {recheck} from './p5-cloud-check.mjs'
import {verifyURL,mailURL,lineURL} from '../src/inquiry/notify.ts'
import fs from 'node:fs'
import {join,basename} from 'node:path'
import assert from 'node:assert/strict'
import {localBrowser} from './browser.mjs'
import {databaseFile} from './d1-install.mjs'
import {DatabaseSync,backup} from 'node:sqlite'
import {generateKeyPair,exportJWK,SignJWT} from 'jose'
const inline=['private-inline','private-mobile'].includes(process.argv[2])
const automatic=inline||process.argv[2]==='private-automatic'
const submitLabel=automatic||process.argv[2]==='private-submit'
const concise=submitLabel||process.argv[2]==='private-concise'
const turnstile=concise||process.argv[2]==='private-turnstile'
const spinner=turnstile||process.argv[2]==='private-spinner'
const complete=spinner||process.argv[2]==='private-complete'
  ? JSON.parse(fs.readFileSync(join(root,'.local/p6a-control/chia-lin-trial-p6a-'+process.argv[2].slice(8)+'-build.json'),'utf8')) : null
if(complete)assert.match(complete.dir,/^real-[a-zA-Z0-9]{6}$/)
const confirmation=!!complete||process.argv[2]==='private-confirmation'
const styles=confirmation||process.argv[2]==='private-styles'
const access=styles||process.argv[2]==='private-inquiry'
const location=access?join(root,'.local',complete?.dir??(confirmation?'real-dcYPoO':styles?'real-we7KWQ':'real-ZI2qto'),'chia-lin-5-astro'):root
const id=complete?.id??(confirmation?'cloud-7dj9Ap':styles?'cloud-Nkk1xf':access?'cloud-5Jr4uG':process.argv[2])
assert.equal(basename(root),'chia-lin-5-astro')
assert.match(id,/^cloud-[a-zA-Z0-9]{6}$/)
const base=join(location,'.local',id)
assert.equal(process.argv.length,3)
const json=file=>JSON.parse(fs.readFileSync(file))
const dir=join(base,'prebuilt/.cloudflare/output/v1')
const {manifest,origin}=json(join(base,'manifest.json'))
const checked=recheck(location,id)
const preflight=json(join(base,'preflight.json'))
assert.equal(checked.outputSHA256,preflight.outputSHA256)
const conf=json(join(dir,'workers/default/worker.config.json'))
const indexing=preflight.phase==='release'
assert.equal(conf.name,access?'chia-lin-trial-p6a':indexing?'chia-lin-prod-dry':'chia-lin-trial-dry')
assert.equal(origin,access?'https://chia-lin-trial-p6a.henry-web-studio.workers.dev':indexing?'https://chia-lin-test.example.org':'https://preview.example.invalid')
assert.equal(preflight.transport,indexing||turnstile?'email-line':'off')
assert.equal(preflight.deployAuthorized,false)
const prefix='workers/default/bundle/'
const entry=prefix+conf.manifest.mainModule
const modules=[entry,...Object.keys(manifest).filter(n=>n.startsWith(prefix)&&n!==entry)].map(f=>({type:'ESModule',path:join(dir,f)}))
const port=access?4719:4717, p=makeFour('delivery',port)
const file=join(root,access||indexing?'.local':'evidence/5','delivery-'+p.id)
fs.mkdirSync(join(file,'..'),{recursive:true})
const report={at:new Date(),copy:p.id,artifact:id,indexing,...checked,providers:'mocked by Miniflare outboundService',steps:[],errors:[],ok:false}
const save=()=>fs.writeFileSync(file+'.json',JSON.stringify(report,null,2)+'\n')
const step=(name,data)=>{report.steps.push({name,data});save();console.log(name,data)}
const contact={company:'QA',name:'QA User',email:'form@example.invalid',phone:'00000000',message:'synthetic only'}
const bindings={INQUIRY_MODE:'live',INQUIRY_ORIGIN:origin,INQUIRY_HASH_KEY:'offline-test'.repeat(4),TURNSTILE_SITE_KEY:'test-widget',TURNSTILE_SECRET:'synthetic',
  BREVO_API_KEY:'dummy',INQUIRY_FROM:'sender@example.invalid',INQUIRY_TO:'inbox@example.invalid',LINE_CHANNEL_ACCESS_TOKEN:'dummy',LINE_TO:'U'+'0'.repeat(32)}
const team='local-demo.cloudflareaccess.com',audience='f'.repeat(64)
const {publicKey,privateKey}=await generateKeyPair('RS256')
const assertion=await new SignJWT({type:'app'}).setProtectedHeader({alg:'RS256',kid:'demo'}).setAudience(audience)
  .setIssuer('https://'+team).setSubject('operator').setExpirationTime('5m').sign(privateKey)
const effective=access?{INQUIRY_MODE:'access',INQUIRY_ORIGIN:origin,INQUIRY_HASH_KEY:bindings.INQUIRY_HASH_KEY,
  ...(turnstile?{TURNSTILE_SITE_KEY:bindings.TURNSTILE_SITE_KEY,TURNSTILE_SECRET:bindings.TURNSTILE_SECRET}:{}),
  INQUIRY_DELIVERY:JSON.stringify({...bindings,team,audience,BREVO_API_KEY:'x'.repeat(24),LINE_CHANNEL_ACCESS_TOKEN:'y'.repeat(40)})}:bindings
assert.deepEqual(Object.keys(conf.env).sort(),['ASSETS','DB','IMAGES','MEDIA','SESSION',...(indexing||access?Object.keys(effective):[])].sort())
const received={verify:0,email:[],line:[]}
const references=new Map()
let outage=false
async function localOnly(request) {
  try {
    if(access&&request.url==='https://'+team+'/cdn-cgi/access/certs'){
      received.verify++
      return Response.json({keys:[{...await exportJWK(publicKey),kid:'demo',alg:'RS256'}]})
    }
    assert.equal(request.method,'POST')
    const body=await request.json()
    if(request.url===verifyURL){
      received.verify++
      assert.equal(body.secret,'synthetic')
      return Response.json({success:body.response==='test-token',hostname:new URL(origin).hostname,action:'inquiry'})
    }
    if(request.url===mailURL){
      assert.ok([contact.email,'browser@example.invalid','second@example.invalid'].includes(body.replyTo.email))
      assert.equal(body.to[0].email,bindings.INQUIRY_TO)
      assert.ok(body.textContent.includes(contact.message))
      const key=body.headers.idempotencyKey
      const ref=body.subject.match(/CL-\d{8}-\d{3,}$/)?.[0]
      assert.ok(key&&ref&&!body.subject.includes(key))
      if(references.has(key))assert.equal(references.get(key),ref)
      references.set(key,ref)
      received.email.push(ref)
      if(outage)return new Response(null,{status:503})
      return Response.json({messageId:'in-process'},{status:201})
    }
    if(request.url===lineURL){
      const key=request.headers.get('x-line-retry-key')
      const ref=references.get(key)
      assert.ok(ref&&received.email.includes(ref)&&body.messages[0].altText.includes(ref))
      assert.equal(body.to,bindings.LINE_TO)
      assert.ok(!JSON.stringify(body.messages).includes('@example.invalid'))
      for(const k of ['email','name','phone','message'])assert.ok(!JSON.stringify(body.messages).includes(contact[k]))
      received.line.push(ref)
      return Response.json({})
    }
    throw Error('Unexpected outbound request')
  }catch(e){report.errors.push(e.name);return new Response(null,{status:503})}
}
// The bare simulator and the Astro plugin derive different local filenames
// from the same binding. Seed only a missing mock target in this fresh lab.
const dbPath=databaseFile(p)
const mockPath=join(dbPath,'..','88bf68ae7c160547e76fc32dcd8596e6c3a1b1d721f9de44da87338a696c7b7e.sqlite')
assert.ok(!fs.existsSync(mockPath))
const source=new DatabaseSync(dbPath,{readOnly:true})
try{await backup(source,mockPath)}finally{source.close()}
const mf=new Miniflare(convertV4MiniflareOptions({
  host:'127.0.0.1',port,cf:false,telemetry:{enabled:false},resourcePersistencePath:join(p.dir,'.local/db',p.id,'v3'),
  workers:[{name:'gate',modules:true,serviceBindings:{SITE:'site'},
    script:"export default {fetch(r,e){const req=new Request(r);req.headers.set('Host',new URL(r.url).host);return e.SITE.fetch(req)}}"},
    {name:'site',modulesRoot:join(dir,prefix),modules,compatibilityDate:conf.compatibilityDate,compatibilityFlags:conf.compatibilityFlags,
    d1Databases:{DB:'chia-lin-local-site-db-1229'},r2Buckets:{MEDIA:'chia-lin-local-site-media-1229'},
    kvNamespaces:{SESSION:'no-sessions'},bindings:effective,outboundService:localOnly}]
}))
let browser
const headers={origin,'content-type':'application/json','CF-Connecting-IP':'192.0.2.71','sec-fetch-site':'same-origin'}
if(access)headers['cf-access-jwt-assertion']=assertion
const post=(path,data)=>mf.dispatchFetch(origin+path,{method:'POST',headers,body:JSON.stringify(data),redirect:'manual'})
try {
  save()
  const db=await mf.getD1Database('DB','site')
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM ec_products').first('n'),176)
  const urls=['/','/products/','/en/products/','/products/?q=test','/products/?preview=1']
  for(const path of urls){
    const page=await mf.dispatchFetch(origin+path)
    const html=await page.text()
    assert.equal(page.status,200,path)
    assert.equal(html.includes('content="index,follow"'),indexing&&!path.includes('?'),path)
    if(!path.includes('?'))assert.ok(html.includes('rel="canonical" href="'+origin+path+'"'),path)
    if(!indexing||path.includes('preview'))assert.match(page.headers.get('x-robots-tag')??'',/noindex/)
    else if(!path.includes('?'))assert.doesNotMatch(page.headers.get('x-robots-tag')??'',/noindex/)
  }
  const xml=await (await mf.dispatchFetch(origin+'/sitemap.xml')).text()
  assert.equal(xml.split('<loc>'+origin+'/').length-1,466)
  step('HTTPS origin, canonical, indexing and private queries',{indexing,pages:urls.length,sitemap:466})
  const prod=await post('/api/catalogue.json',{lang:'zh',codes:['70']})
  assert.equal(prod.status,200)
  const [{productId,wpId,code,selectionVersion,photo}]=await prod.json()
  const raw=await mf.dispatchFetch(origin+photo)
  assert.equal(raw.status,200)
  const bytes=(await raw.arrayBuffer()).byteLength
  step('live catalogue with private local media',{code,bytes})
  const autoWidget=automatic||indexing
  const body={contact,website:'',kind:'products',lang:'zh',token:'test-token',...(autoWidget?{}:{consent:true}),items:[{productId,wpId,code,selectionVersion,qty:3}]}
  const deliver=async(data,expected)=>{
    const r=await post('/api/inquiry-send/',data)
    const response=await r.json()
    assert.equal(r.status,expected,response.code)
    assert.equal(response.mock,false)
    assert.ok(r.headers.get('cache-control').includes('no-store'))
    return response.receipt
  }
  await deliver({...body,token:'bad'},403)
  if(access){
    if(!turnstile)body.token='access'
    else await deliver({...body,token:'access'},403)
    const verified=received.verify
    delete headers['cf-access-jwt-assertion']
    await deliver(body,403)
    assert.equal(received.verify,verified)
    headers['cf-access-jwt-assertion']=assertion
    if(turnstile)step('Access alone and Turnstile alone both rejected')
  }
  await deliver({...body,items:[{...body.items[0],wpId:1}]},422)
  assert.equal(received.email.length,0)
  const receipt=await deliver(body,200)
  assert.equal(await deliver(body,200),receipt)
  assert.deepEqual(received.line,[receipt])
  assert.deepEqual(received.email,[receipt])
  step('rejected challenge and stale product, valid request and replay',{mail:1,line:1})
  outage=true
  const en=await post('/api/catalogue.json',{lang:'en',codes:['70']})
  const [enProduct]=await en.json()
  assert.equal(enProduct.productId,productId)
  assert.equal(enProduct.selectionVersion,selectionVersion)
  assert.notEqual(enProduct.wpId,wpId)
  const other={...body,lang:'en',contact:{...contact,email:'second@example.invalid'},items:[{...body.items[0],wpId:enProduct.wpId}]}
  const failed=await deliver(other,502)
  assert.ok(failed && failed!==receipt)
  assert.equal(await deliver(other,409),failed)
  assert.equal(received.line.length,1)
  await db.prepare('UPDATE chia_inquiry SET lease=0 WHERE receipt GLOB ?').bind(failed+':*').run()
  outage=false
  assert.equal(await deliver(other,200),failed)
  assert.deepEqual(received.email,[receipt,failed,failed])
  assert.deepEqual(received.line,[receipt,failed])
  step('mail 503, busy lease, same key retry after simulated expiry',{calls:3,alerts:2})
  // All Chrome traffic is routed directly to the harness. Only the widget
  // script is synthetic. The page, CSP, client JS and POST are from the pack.
  const session=await localBrowser('http://localhost:'+port)
  browser=session.browser
  const {page}=session
  const statuses=[]
  let widget=0
  const types={css:'text/css',js:'text/javascript',svg:'image/svg+xml',png:'image/png',ico:'image/x-icon',jpg:'image/jpeg',webp:'image/webp',woff2:'font/woff2'}
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url())
    if(url.href==='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'){
      widget++
      return route.fulfill({contentType:'text/javascript',body:"window.turnstile={render(el,opts){el.style.height='65px';this.opts=opts;opts.callback('test-token');return 'test'},remove(){this.opts=null},reset(){this.opts.callback('test-token')}}"})
    }
    if(url.origin!==origin)return route.abort()
    const name='workers/default/assets'+url.pathname
    if(Object.hasOwn(manifest,name))return route.fulfill({contentType:types[name.split('.').at(-1)],body:fs.readFileSync(join(dir,name))})
    if(request.resourceType()==='image')return route.abort()
    const h=await request.allHeaders()
    delete h['accept-encoding']
    h['cf-connecting-ip']='192.0.2.74'
    if(access){
      if(turnstile&&url.pathname==='/api/inquiry-send/')assert.match(h.cookie??'',/CF_Authorization=mock-session/)
      h['cf-access-jwt-assertion']=assertion
    }
    const r=await mf.dispatchFetch(url.href,{headers:h,method:request.method(),body:request.postDataBuffer()||undefined,redirect:'manual'})
    const fields=Object.fromEntries(r.headers)
    for(const key of ['content-encoding','transfer-encoding','content-length'])delete fields[key]
    if(request.method()==='POST'&&url.pathname==='/api/inquiry-send/')statuses.push(r.status)
    return route.fulfill({status:r.status,headers:fields,body:Buffer.from(await r.arrayBuffer())})
  })
  page.on('pageerror',e=>report.errors.push(e.name))
  page.setDefaultTimeout(30000)
  if(styles){
    for(const width of [1440,390]){
      await page.setViewportSize({width,height:920})
      const pages=[]
      for(const path of ['/contact/','/products/','/news/','/en/contact-us/','/en/products/','/en/latest-news/']){
        await page.goto(origin+path)
        await page.evaluate(()=>document.fonts.ready)
        const result=await page.locator('.page-banner:visible').evaluate(el=>{
          const art=getComputedStyle(el,'::before')
          return {height:el.offsetHeight,art:art.backgroundImage.includes('/mix/contact-medicines.svg'),
            size:getComputedStyle(el.querySelector('h1 small')).fontSize,
            label:document.querySelector('#quote-preview .quote-actions a')?.textContent.trim(),
            full:Math.abs(parseFloat(art.width)-innerWidth)<2}
        })
        console.log(width,path,result)
        assert.ok(result.art&&result.full)
        assert.equal(result.label,path.startsWith('/en/')?'Continue to inquiry':'前往詢價')
        if(submitLabel&&(path==='/contact/'||path==='/en/contact-us/')){
          const submit=page.locator('#request [type=submit]:enabled')
          await submit.waitFor()
          assert.equal(await submit.textContent(),path==='/contact/'?'送出表單':'Submit form')
          assert.equal(await submit.locator('i,svg').count(),0)
          assert.equal(await page.locator('#iq-challenge').isVisible(),automatic)
          const gap=await submit.evaluate((el,target)=>el.getBoundingClientRect().top-document.querySelector(target).getBoundingClientRect().bottom,automatic?'#iq-challenge':'.iq-consent')
          assert.ok(Math.abs(gap-24)<1,'button gap '+gap)
          if(inline){
            const en=path.startsWith('/en/')
            const form=page.locator('#request')
            const hints=form.locator('.iq-error:visible')
            await submit.click()
            assert.equal(await hints.count(),4)
            assert.equal(await form.locator(':focus').getAttribute('name'),'name')
            assert.equal(await form.locator('#iq-status').isVisible(),false)
            assert.equal(await hints.first().innerText(),en?'Enter your name.':'請填寫姓名。')
            assert.equal(await form.locator('[aria-invalid=true]').count(),4)
            assert.ok(await form.evaluate(f=>Array.from(f.querySelectorAll('[aria-invalid]')).every(el=>{
              const hint=document.getElementById(el.getAttribute('aria-describedby'))
              return hint.getBoundingClientRect().top>=el.getBoundingClientRect().bottom &&
                getComputedStyle(hint).color===getComputedStyle(el).borderTopColor
            })))
            if(!en)await form.locator('.iq-entries').screenshot({path:join(root,'.local','errors-'+width+'.png'),animations:'disabled'})
            await form.locator('[name=email]').fill('invalid@')
            assert.equal(await form.locator('#iq-error-email').innerText(),en?'Enter a valid email address.':'請輸入完整的電子信箱。')
            for(const [name,value] of Object.entries(contact))await form.locator('[name="'+name+'"]').fill(value)
            assert.equal(await hints.count(),0)
            assert.equal(await form.locator('[aria-invalid],[aria-describedby^="iq-error-"]').count(),0)
            assert.deepEqual(statuses,[])
          }
          if(path==='/contact/')await page.locator('.iq-end').screenshot({path:join(root,'.local','submit-'+width+'.png')})
        }
        if(path==='/products/'||path==='/contact/'||path==='/news/'){
          await page.screenshot({path:join(root,'.local','styles-'+width+'-'+path.split('/')[1]+'.png'),
            clip:{x:0,y:0,width,height:width>500?365:280},animations:'disabled'})
        }
        pages.push(result)
      }
      assert.equal(new Set(pages.map(p=>p.height)).size,1)
      assert.equal(new Set(pages.map(p=>p.size)).size,1)
      step('Matched full-width banners and inquiry CTA',{width,pages:pages.length})
    }
    statuses.length=0
  }
  await page.setViewportSize({width:390,height:844})
  async function checkForm(){
    assert.equal(await page.locator('#iq-consent').count(),automatic?0:1)
    if(automatic)assert.ok(await page.locator('.iq-privacy a').isVisible())
    assert.equal(await page.locator('#iq-challenge[data-key]').count(),1)
    assert.equal(await page.locator('.iq-end > p:visible:not(.iq-consent,.iq-privacy)').count(),0)
  }
  async function checkConfirmation(en){
    const result=page.locator('#iq-complete')
    await result.waitFor()
    assert.equal(await result.locator('h1').innerText(),en?'Form submitted.':'表單已送出。')
    assert.equal(await result.locator('p').innerText(),en?'Thank you for your message. We’ll be in touch soon.':'感謝您的來信，我們會盡快與您聯繫。')
    assert.equal(await page.locator('#iq-complete h1:focus').count(),1)
    assert.equal(await page.locator('#request:visible,.page-banner:visible').count(),0)
    assert.doesNotMatch(await page.locator('body').innerText(),/CL-\d{8}-/)
    assert.equal(new URL(await result.locator('section a').getAttribute('href'),origin).pathname,en?'/en/':'/')
    assert.equal(new URL(await result.locator('nav a').last().getAttribute('href'),origin).pathname,en?'/en/contact-us/':'/contact/')
    for(const width of [390,1280]){
      await page.setViewportSize({width,height:width===390?844:770})
      assert.ok(await page.evaluate(()=>scrollY===0&&document.documentElement.scrollWidth<=innerWidth))
      await page.screenshot({path:join(root,'.local','done-'+(en?'en':'zh')+'-'+width+'.png'),animations:'disabled'})
    }
  }
  if(turnstile)await page.context().addCookies([{url:origin,name:'CF_Authorization',value:'mock-session',secure:true,httpOnly:true}])
  await page.goto(origin+'/contact/'+(spinner?'#clq='+[code,3,productId,selectionVersion].join(':'):''))
  if(concise)await checkForm()
  assert.equal(await page.locator('#request').getAttribute('data-mode'),'live')
  const button=page.locator('#request [type=submit]:enabled')
  await button.waitFor()
  assert.equal(widget,autoWidget?(styles?5:1):0)
  if(autoWidget){
    await page.evaluate(()=>window.turnstile.opts['expired-callback']())
    assert.ok(await page.locator('#request [type=submit]').isDisabled())
    await page.evaluate(()=>document.querySelector('#request').requestSubmit())
    assert.deepEqual(statuses,[])
    await page.evaluate(()=>window.turnstile.opts.callback('test-token'))
    await button.waitFor()
  }
  for(const [name,value] of Object.entries({...contact,email:'browser@example.invalid'}))await page.locator('#request [name="'+name+'"]').fill(value)
  if(!autoWidget)await page.locator('#iq-consent').check()
  if(submitLabel){
    await button.waitFor()
    assert.equal(await button.textContent(),'送出詢價')
    assert.equal(await page.locator('#iq-challenge').evaluate(el=>el.hidden),false)
    assert.equal(widget,automatic?5:1)
  }
  if(complete){
    const send=page.locator('#request [type=submit]')
    const before=await send.boundingBox()
    const gate=Promise.withResolvers()
    await page.route(origin+'/api/inquiry-send/',async route=>{
      if(spinner)await gate.promise
      await route.fulfill({status:502,json:{success:false,code:'failed'}})
    },{times:1})
    try{
      const request=page.waitForRequest(origin+'/api/inquiry-send/')
      await button.click()
      const payload=(await request).postDataJSON()
      if(automatic)assert.ok(!('consent' in payload))
      if(spinner){
        assert.equal(payload.kind,'products')
        assert.deepEqual(payload.items,body.items)
        assert.equal(await page.locator('#iq-omit,#iq-omit-label,#iq-status:visible').count(),0)
        assert.ok(await send.isDisabled())
        assert.equal(await send.getAttribute('aria-busy'),'true')
        const after=await send.boundingBox()
        assert.equal(before.width,after.width)
        assert.equal(before.height,after.height)
        const css=await send.evaluate(el=>{
          const spin=getComputedStyle(el,'::after')
          return [spin.animationName,spin.animationIterationCount,getComputedStyle(el.firstElementChild).visibility]
        })
        assert.deepEqual(css,['iq-spin','infinite','hidden'])
        await send.screenshot({path:join(root,'.local','inquiry-spinner.png')})
      }
    }finally{gate.resolve()}
    await page.locator('#iq-status.invalid').waitFor()
    assert.equal(await send.getAttribute('aria-busy'),null)
    assert.ok(await send.isEnabled())
    assert.equal(await page.locator('#iq-note').inputValue(),contact.message)
    assert.equal(await page.locator('#iq-complete').count(),0)
    assert.ok(await page.locator('#inquiry .page-banner').isVisible())
  }
  await button.click()
  if(complete||!access){
    await checkConfirmation(false)
  }else if(!confirmation){
    await page.waitForFunction(()=>document.querySelector('#iq-status').textContent.includes('郵件服務已受理'))
  }else{
    await page.waitForFunction(()=>document.querySelector('#iq-status').textContent==='表單已送出。')
    assert.doesNotMatch(await page.locator('#request').innerText(),/私有站會實際寄送|CL-\d{8}-/)
  }
  assert.deepEqual(statuses,[200])
  assert.equal(widget,automatic?5:access&&!turnstile?0:1)
  assert.equal(await page.locator('#iq-note').inputValue(),'')
  assert.equal(received.line.length,3)
  if(confirmation||indexing){
    const first=received.email.at(-1)
    assert.equal(received.line.at(-1),first)
    await page.goto(origin+'/en/contact-us/')
    if(concise)await checkForm()
    assert.doesNotMatch(await page.locator('#request').innerText(),/Private site\. Submitting/)
    for(const [name,value] of Object.entries({...contact,email:'browser@example.invalid'}))await page.locator('#request [name="'+name+'"]').fill(value)
    if(!autoWidget)await page.locator('#iq-consent').check()
    const sent=page.waitForRequest(origin+'/api/inquiry-send/')
    await button.click()
    const payload=(await sent).postDataJSON()
    if(autoWidget)assert.ok(!('consent' in payload))
    assert.equal(payload.kind,'contact')
    assert.deepEqual(payload.items,[])
    if(complete||indexing)await checkConfirmation(true)
    else await page.waitForFunction(()=>document.querySelector('#iq-status').textContent==='Form submitted.')
    assert.notEqual(first,received.email.at(-1))
    assert.equal(received.email.at(-1),received.line.at(-1))
    assert.equal(received.line.length,4)
    step('Exact bilingual success messages without receipt, provider references retained')
  }
  assert.deepEqual(report.errors,[])
  step('Chromium on isolated HTTPS, verification → live POST → receipt',{version:browser.version(),statuses,widget,verify:received.verify})
  const n=()=>db.prepare('SELECT COUNT(*) n FROM chia_inquiry').first('n')
  assert.equal(await n(),confirmation||indexing?4:3)
  await db.prepare('UPDATE chia_inquiry SET expires=0 WHERE receipt GLOB ?').bind(receipt+':*').run()
  await db.prepare("WITH RECURSIVE cnt(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM cnt WHERE i<101) INSERT INTO chia_inquiry (fingerprint,receipt,expires,lease) SELECT 'old'||i,'expired'||i,-i,0 FROM cnt").run()
  const newer=await deliver(body,200)
  assert.ok(newer&&newer!==receipt)
  assert.equal(received.email.at(-1),newer)
  assert.equal(await n(),confirmation||indexing?5:4)
  step('D1 expiry backlog rotates old receipt inside the same statement',{older:101,remaining:1})
  await db.prepare('UPDATE chia_inquiry SET expires=0 WHERE receipt GLOB ?').bind(newer+':*').run()
  if(!access){
    const worker=await mf.getWorker('site')
    const result=await worker.scheduled({cron:'17 * * * *'})
    const retained=indexing?3:2
    assert.equal(await n(),retained)
    assert.equal(await db.prepare('SELECT COUNT(*) n FROM chia_inquiry WHERE expires=0').first('n'),0)
    step('dispatched scheduled event, expired only',{retained,outcome:result?.outcome})
  }
  assert.deepEqual(report.errors,[])
  report.ok=true
} finally {
  await browser?.close()
  await mf.dispose()
  report.end=new Date()
  save()
  console.log(basename(file))
}
