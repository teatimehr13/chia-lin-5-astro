// Manual EmDash passkey via native UI. No access to identity provider forms or browser profiles.
// Bounded actions on one new synthetic product, one new synthetic upload; no deletion or retry.
import {endUser,origin,out} from './p6a-client.mjs'
import {fixture} from './p6a-build.mjs'
import {adminJourney} from './p6a-interactions.mjs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {writeFileSync,readFileSync,readdirSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
const history={start:new Date(),complete:false,rows:[],steps:[],loginUI:[],accepted:false}
const file='live-admin-'+Date.now()+'.json'
let operation='end user',browser,verified=false
const record=(name,data)=>{history.steps.push({name,data,at:new Date()});console.log(name)}
const methodName=(path,method)=>method+' '+path.replace(/[0-9A-HJKMNP-TV-Z]{26}/g,':id').split('?')[0]
let api
try{
  assert.equal(process.argv.length,2)
  for(const existing of readdirSync(out).filter(f=>/^live-admin-\d+\.json$/.test(f))){
    const old=JSON.parse(readFileSync(join(out,existing),'utf8'))
    assert(!old.rows.some(r=>r.label==='POST /content/products'))
  }
  const client=await endUser()
  operation='browser'
  browser=await chromium.launch({channel:'chrome',headless:false,args:['--start-maximized','--disable-background-networking','--disable-sync']})
  const context=await browser.newContext({acceptDownloads:false,serviceWorkers:'block',locale:'zh-TW',viewport:null})
  await client.protect(context)
  const p=await context.newPage()
  let result=null
  p.on('response',r=>{
    const path=new URL(r.url()).pathname
    if(/^\/_emdash\/api\/auth\/passkey\/(options|verify)$/.test(path)){
      history.loginUI.push({step:path.endsWith('/verify')?'verification':'options',at:new Date(),status:r.status()})
      if(path.endsWith('/verify')||!r.ok())result=r.status()
    }
  })
  const measure=async(label,send,want)=>{
    await delay(1150)
    operation=label
    assert(history.rows.length<43)
    const row={label,at:new Date()}
    history.rows.push(row)
    const t=performance.now()
    const {bytes,headers,status}=await send()
    Object.assign(row,{status,bytes:bytes.length,ms:Math.round((performance.now()-t)*10)/10,
      noindex:!!headers.get('x-robots-tag')?.includes('noindex'),noStore:!!headers.get('cache-control')?.includes('no-store')})
    if(status>=500)row.edgeError=bytes.toString().match(/(?:error[: ]*|error code: |cf-error-code[^>]*>)(110[12]|1027|1015|1000)\b/i)?.[1]??null
    console.log(label,status,row.ms)
    assert([want].flat().includes(status))
    if(status!==304)assert(row.noindex)
    return {bytes,headers,json:()=>JSON.parse(bytes.toString('utf8'))}
  }
  const request=async(label,path,{status=200,headers={}}={})=>{
    assert(/^\/(?:api\/catalogue\.json\?|_image\?|_emdash\/api\/media\/file\/)/.test(path))
    return measure(label,async()=>{
      const r=await client.request(path,{headers})
      return {bytes:Buffer.from(await r.arrayBuffer()),headers:r.headers,status:r.status}
    },status)
  }
  api=async(path,method='GET',body,status=200)=>{
    const init={method}
    if(body instanceof FormData){
      const payload=new Request(origin+'/_emdash/api/media',{method,body})
      init.data=Buffer.from(await payload.arrayBuffer())
      init.headers={'content-type':payload.headers.get('content-type')}
    }else if(body)init.data=body
    const response=await measure(methodName(path,method),async()=>{
      const r=await client.admin(context,'/_emdash/api'+path,init)
      try{return {bytes:await r.body(),headers:new Headers(r.headers()),status:r.status()}}
      finally{await r.dispose()}
    },status)
    assert(response.headers.get('cache-control')?.includes('no-store'))
    const data=response.json()
    if([status].flat()[0]<300)assert(data.success)
    return data.data
  }
  operation='manual passkey'
  const page=await p.goto(origin+'/_emdash/admin/login',{waitUntil:'domcontentloaded',timeout:45000})
  history.page=page.status()
  assert(page.ok()&&new URL(p.url()).origin===origin)
  await p.bringToFront()
  console.log('Waiting for the operator at the protected login UI')
  const stop=Date.now()+240000
  while(result===null&&!p.isClosed()&&Date.now()<stop)await delay(500)
  assert(result===200)
  await delay(4000)
  const me=await api('/auth/me')
  assert(me.role===50&&me.email==='operator-6a@example.invalid')
  verified=true;history.accepted=true
  record('licensed operator',{role:me.role,manualPasskey:true})
  const upload=async()=>{
    const name='sample-colour.jpg'
    const bytes=await fixture(name)
    const body=new FormData()
    body.set('file',new Blob([bytes],{type:'image/jpeg'}),name)
    body.set('deduplicate','false')
    const {item}=await api('/media','POST',body,[200,201])
    assert(item.status==='ready'&&item.url)
    return {item,bytes}
  }
  await adminJourney({api,request,record,upload})
  history.complete=true
}catch(e){
 history.failedAt=operation
 history.line=e.stack?.match(/p6a-(?:live-admin|interactions|client)\.mjs:\d+/)?.[0]??'client'
 process.exitCode=1
}finally{
 if(verified)try{
   await api('/auth/logout','POST',{})
   await api('/auth/me','GET',undefined,401)
   history.logout=true
 }catch{history.logout=false;process.exitCode=1}
 await browser?.close().catch(()=>{})
 history.end=new Date()
 writeFileSync(join(out,file),JSON.stringify(history,null,2)+'\n',{flag:'wx'})
 console.log(file,history.complete,history.failedAt??'',history.line??'')
}
