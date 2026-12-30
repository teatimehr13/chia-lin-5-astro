import {registerHooks} from 'node:module'
import {stageQA} from './p6a-qa-stage.mjs'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
const url=new URL('p6a-lab.mjs',import.meta.url).href
const hook=registerHooks({load(path,ctx,next){
  const r=next(path,ctx)
  if(path!==url)return r
  return {...r,source:String(r.source).replace('await journey({...context,first,upload})','report.qaLocal=true')
    .replaceAll('test-admin@example.invalid','operator-6a@example.invalid').replace("await api('/auth/logout','POST',{})","")}
}})
const {rehearsal}=await import('./p6a-lab.mjs')
hook.deregister()
const src=(await stageQA('const denied = authBoundary(request,')).toString()
const html=JSON.parse(src.split('return new Response(')[1].split(".replaceAll('QA_NONCE'")[0])
await rehearsal('p6a-7CEoue',{port:4877,more:async({browser,origin,mf,cookies})=>{
 const ctx=await browser.newContext({serviceWorkers:'block'})
 const p=await ctx.newPage()
 await ctx.route('**/*',async route=>{
  const r=route.request()
  const u=new URL(r.url())
  if(u.origin!==origin)return route.abort()
  if(u.pathname==='/_emdash/qa-6a')return route.fulfill({contentType:'text/html',body:html})
  if(!/^\/(?:_emdash\/api|_image|api\/catalogue)/.test(u.pathname))return route.abort()
  const headers=await r.allHeaders()
  for(const h of ['host','content-length','connection','accept-encoding','cookie'])delete headers[h]
  if(headers['x-trial-view']!=='visitor')headers.cookie=[...cookies.values()].join('; ')
  const res=await mf.dispatchFetch(r.url(),{method:r.method(),headers,body:r.postDataBuffer()||undefined,redirect:'manual'})
  for(const c of res.headers.getSetCookie())cookies.set(c.split('=')[0],c.split(';')[0])
  const fields=Object.fromEntries(res.headers)
  for(const key of ['content-length','content-encoding','transfer-encoding','connection','set-cookie'])delete fields[key]
  return route.fulfill({status:res.status,headers:fields,body:Buffer.from(await res.arrayBuffer())})
 })
 await p.goto(origin+'/_emdash/qa-6a')
 const check=p.waitForEvent('download',{timeout:83000})
 await p.locator('button').click()
 const result=JSON.parse(readFileSync(await (await check).path()))
 console.log(result.complete,result.logout,result.checks,result.rows.slice(-5))
 writeFileSync(new URL('../evidence/6a/local-browser-qa-'+Date.now()+'.json',import.meta.url),JSON.stringify(result,null,2)+'\n',{flag:'wx'})
 await ctx.close()
 assert(result.complete&&result.logout)
}})
