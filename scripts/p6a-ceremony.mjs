// A new disposable, headed browser for the approved hostname only. The user personally
// signs into Cloudflare and controls the physical authenticator. No login state export.
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {randomBytes} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'

export async function enroll({origin,arm,lock,verify,readDB,record,mark}){
  assert.equal(origin,'https://chia-lin-trial-p6a.henry-web-studio.workers.dev')
  const browser=await chromium.launch({channel:'chrome',headless:false,args:['--start-maximized','--disable-background-networking','--disable-sync']})
  let active=false
  try{
    const context=await browser.newContext({acceptDownloads:false,serviceWorkers:'block',viewport:null})
    const page=await context.newPage()
    await page.bringToFront()
    const url=origin+'/offline/'
    mark('interactive Cloudflare sign-in')
    // Never observe any IdP input, response, title, content, challenge or cookies.
    await page.goto(url,{waitUntil:'domcontentloaded',timeout:45000}).catch(()=>{})
    const stop=Date.now()+360000
    let ready=false
    const reached=new Set()
    while(Date.now()<stop&&!page.isClosed()){
      const u=new URL(page.url())
      const state=u.origin===origin?(u.pathname==='/offline/'?'protected static page':'other on-site route'):
        u.hostname.endsWith('.cloudflareaccess.com')?'access sign-in':
        u.hostname==='dash.cloudflare.com'?'cloudflare login':'outside test origin'
      if(!reached.has(state)){reached.add(state);record('browser state',state);mark(state)}
      if(page.url()===url&&await page.title().catch(()=>'')==='暫時無法讀取資料'){
        ready=true
        break
      }
      await sleep(1200)
    }
    assert(ready)
    const valid=await page.evaluate(expected=>location.href===expected&&isSecureContext&&document.scripts.length===0&&
        document.querySelector('img')?.alt==='合成型錄'&&!!window.PublicKeyCredential,url)
    assert(valid)
    async function show(msg){
      assert.equal(page.url(),url)
      await page.evaluate(({msg,url})=>{
        if(location.href!==url)throw Error()
        const main=document.querySelector('main')
        const h=document.createElement('h1');h.textContent='嘉林 6A 私有測試'
        const p=document.createElement('p');p.textContent=msg
        main.replaceChildren(h,p)
      },{url,msg})
    }
    await show('已確認受保護的測試入口。正在檢查空庫，請保持此視窗開啟。')
    record('authorized static asset',{offline:true,realHTTPS:true})
    await verify()
    const before=await readDB('empty')
    assert.equal(before.tables,0)
    const key=randomBytes(32).toString('hex')
    active=true
    await arm(key)
    await verify()
    const setup=async(path,body)=>{
      assert(['status','','admin','admin/verify'].includes(path))
      const method=body?'POST':'GET'
      mark('setup '+method+' '+path)
      const start=performance.now()
      const r=await context.request.fetch(origin+'/_emdash/api/setup'+(path?'/'+path:''),{
        method,headers:{'X-Chia-Setup':key,Origin:origin,'X-EmDash-Request':'1'},
        ...(body?{data:body}:{}),ignoreHTTPSErrors:false,failOnStatusCode:false,
        maxRedirects:0,maxRetries:0,timeout:100000})
      const content=await r.text()
      const h=r.headers()
      const code=content.match(/(?:error[: ]*|error code: |cf-error-code[^>]*>)(110[12]|1027|1015|1000)\b/i)?.[1]??null
      record('setup request',{at:new Date().toISOString(),path:path||'create',method,status:r.status(),
        elapsedMs:Math.round(performance.now()-start),bytes:Buffer.byteLength(content),
        edge:h.server==='cloudflare',noStore:h['cache-control']?.includes('no-store')??false,
        json:h['content-type']?.includes('application/json')??false,code})
      assert(r.ok()&&h['cache-control']?.includes('no-store')&&h['content-type']?.includes('application/json'))
      const parsed=JSON.parse(content)
      assert.equal(parsed.success,true)
      return parsed.data
    }
    const status=await setup('status')
    assert.equal(status.needsSetup,true)
    const initialized=await readDB('initialized')
    assert(initialized.tables===82&&initialized.users===0&&initialized.collections===7&&
      initialized.fields===82&&initialized.products===0&&initialized.credentials===0)
    const install=await setup('',{title:'Private test catalogue',includeContent:false})
    assert(install.seedComplete)
    const seeded=await readDB('seed')
    assert(seeded.collections===7&&seeded.fields===82&&seeded.users===0&&seeded.products===0)
    await show('請確認網址為本案 workers.dev。按下方按鈕，選擇你保管的實體裝置或 Windows Hello 建立本案通行金鑰。請勿分享驗證碼。')
    const {options}=await setup('admin',{email:'operator-6a@example.invalid',name:'Trial operator'})
    assert.equal(options.rp.id,new URL(origin).hostname)
    mark('operator passkey')
    const credential=await page.evaluate(({url,options})=>{
      if(location.href!==url||!isSecureContext)throw Error()
      return new Promise(resolve=>{
        const b=document.createElement('button')
        b.textContent='建立本案管理員通行金鑰'
        b.style.cssText='font-size:18px;background:#135550;color:white;padding:15px;cursor:pointer'
        const timer=setTimeout(()=>resolve(null),210000)
        b.addEventListener('click',async e=>{
          if(!e.isTrusted||location.href!==url)return
          b.disabled=true
          try{
            const c=await navigator.credentials.create({publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(options)})
            resolve(c.toJSON())
          }catch{resolve(null)}finally{clearTimeout(timer)}
        },{once:true})
        document.querySelector('main').append(b)
      })
    },{url,options})
    assert(credential)
    const {user}=await setup('admin/verify',{credential})
    assert.equal(user.role,50)
    const done=await readDB('registered')
    assert(done.users===1&&done.credentials===1&&done.admins===1&&done.products===0)
    record('verified administrator',{role:50,userOperated:true})
    await show('已建立測試管理員。請保管通行金鑰，稍後以新的工作階段驗證。此視窗將自動關閉。')
    await sleep(3000)
  }finally{
    try{if(active)await lock()}
    finally{await browser.close().catch(()=>{})}
  }
}
