// A dry check on a clean Access-only browser. Never clicks or logs into EmDash.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {origin,endUser} from './p6a-client.mjs'
import {writeFileSync} from 'node:fs'
const audit={at:new Date(),complete:false}
let browser
try{
 const c=await endUser(false,true)
 browser=await chromium.launch({channel:'chrome',headless:true})
 const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false})
 await c.protect(context)
 const p=await context.newPage()
 const reply=await p.goto(origin+'/_emdash/qa-6a')
 assert(reply.status()===200&&p.url()===origin+'/_emdash/qa-6a'&&await p.title()==='6A 後台驗收')
 audit.page=reply.status()
 audit.status=await p.evaluate(async()=>{
   const r=await fetch('/_emdash/api/auth/me',{cache:'no-store',credentials:'same-origin',redirect:'error',method:'GET',
    headers:{'X-EmDash-Request':'1'},signal:AbortSignal.timeout(40000)})
   return r.status
 })
 assert.equal(audit.status,401)
 audit.complete=true
}catch(e){audit.failed=e.stack?.match(/p6a-read-qa\.mjs:\d+/)?.[0]??'client';process.exitCode=1}
finally{
 await browser?.close()
 writeFileSync(new URL('../evidence/6a/cloud/dry-qa-'+Date.now()+'.json',import.meta.url),JSON.stringify(audit,null,2)+'\n',{flag:'wx'})
 console.log(audit)
}
