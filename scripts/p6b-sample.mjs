// CPU measurements on one isolated, authorized blog. No profiles or credentials exported.
import {chromium} from 'playwright'
import {origin,endUser,out} from './p6b-client.mjs'
import {setTimeout as delay} from 'node:timers/promises'
import {readdirSync,writeFileSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {createInterface} from 'node:readline'
const mode=process.argv[2],batch={at:new Date(),mode,complete:false,rows:[]}
const file='journey-'+Date.now()+'.json'
let browser
function save(){
 writeFileSync(join(out,file),JSON.stringify(batch,null,2)+'\n')
}
function record(row){
 assert(!row.path?.includes('?')&&row.label.length<45&&batch.rows.length<60)
 batch.rows.push(row)
 console.log(row.label,row.status)
 save()
}
try{
 assert(['full','front'].includes(mode)&&origin==='https://studio-blog-p6b.henry-web-studio.workers.dev')
 const old=readdirSync(out).filter(n=>/^journey-\d+\.json$/.test(n)).map(n=>JSON.parse(readFileSync(join(out,n))))
 if(mode==='full')assert(!old.some(x=>x.rows.some(r=>r.method!=='GET')))
 else assert(old.some(x=>x.published))
 const client=await endUser()
 if(mode==='full'){
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-sync']})
  const context=await browser.newContext({acceptDownloads:false,serviceWorkers:'block',locale:'en-US'})
  await client.protect(context)
  const state={}
  for(let attempt=0;attempt<3;attempt++){
   try{
    const {run}=await import('./p6b-journey.mjs?pass='+attempt)
    const {slugs}=await run({context,origin,record,state})
    assert(slugs.length===3)
    batch.published=true
    save()
    break
   }catch(e){
    const where=e.stack?.match(/p6b-journey\.mjs\?pass=\d+:\d+/)?.[0]??'client'
    const msg=e.message?.match(/^(?:[a-z]+\.)*\d*(?:\.[a-z]+)? HTTP \d{3}(?: [A-Z_]+)?$/)?.[0]
    console.log('Paused for review',where,e.name?.match(/^[a-zA-Z]+$/)?.[0],msg??'')
    const input=createInterface({input:process.stdin,terminal:false})
    const command=await Promise.race([new Promise(ok=>input.once('line',ok)),delay(240000,'stop',{ref:false})])
    input.close()
    if(command!=='continue'||attempt===2)throw Error('Stopped')
   }
  }
 }
 assert(mode==='front'||batch.published)
 for(const [label,path] of [['home','/'],['listing','/posts'],['detail','/posts/p6b-trial-1']]){
   for(let n=1;n<=5;n++){
     await delay(2500)
     const start=new Date().toISOString()
     const r=await client.request(path,{headers:{accept:'text/html'}})
     const html=await r.text()
     const end=new Date().toISOString()
     const contentOK=r.status===200&&html.includes('Trial post 1')&&(label==='detail'||html.includes('Trial post 3'))
     record({label:label+'.'+n,path,method:'GET',start,end,status:r.status,contentOK,bytes:Buffer.byteLength(html),
       pop:r.headers.get('cf-ray')?.match(/-([A-Z]{3})$/)?.[1]??null,hit:r.headers.get('cf-cache-status')==='HIT'})
     if(!contentOK)break
   }
 }
 batch.complete=batch.rows.filter(r=>r.contentOK).length===15
 if(!batch.complete)process.exitCode=1
}catch(e){
 batch.stopped=e.stack?.match(/p6b-sample\.mjs:\d+/)?.[0]??'client'
 process.exitCode=1
}finally{
 await browser?.close()
 batch.finished=new Date()
 save()
 console.log(file,batch.complete,batch.stopped,batch.rows.length)
}
