import {adminJourney} from './p6a-interactions.mjs'
import {mediaKey} from '../src/images/pictures.ts'
import {fixture} from './p6a-build.mjs'
import assert from 'node:assert/strict'

// A one-use browser runner. All writes still use the stock session and project guards.
// Generated at build time, with a known synthetic color chart, no storage or telemetry API.
function runTest(journey,mediaKey,base64){
 const button=document.querySelector('button')
 const text=document.querySelector('p')
 const sleep=ms=>new Promise(done=>setTimeout(done,ms))
 const data={start:0,rows:[],checks:[],complete:false,logout:false}
 let signed=false
 const ensure=x=>{if(!x)throw Error()}
 const record=(label,values)=>data.checks.push({label,values})
 async function send(label,path,method,body,expected,extra={}){
   ensure(data.rows.length<43&&path.startsWith('/')&&new URL(path,location.origin).origin===location.origin)
   await sleep(1150)
   const row={seq:data.rows.length+1,label,at:Date.now(),status:0,ms:0}
   data.rows.push(row)
   text.textContent='進行第 '+row.seq+' 項檢查。請留在這一頁，不要重新整理。'
   const t=performance.now()
   const r=await fetch(path,{cache:'no-store',credentials:'same-origin',redirect:'error',method,
    headers:{'X-EmDash-Request':'1',...extra,...(body&&!(body instanceof FormData)?{'Content-Type':'application/json'}:{})},
    body:body instanceof FormData?body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(40000)})
   const bytes=new Uint8Array(await r.arrayBuffer())
   Object.assign(row,{status:r.status,ms:Math.round(performance.now()-t),bytes:bytes.length,
      noindex:!!r.headers.get('x-robots-tag')?.includes('noindex'),noStore:!!r.headers.get('cache-control')?.includes('no-store')})
   if(r.status>=500)row.exceeded=/\b1102\b/.test(new TextDecoder().decode(bytes))
   ensure([expected].flat().includes(r.status))
   return {bytes,headers:r.headers,json:()=>JSON.parse(new TextDecoder().decode(bytes)),status:r.status}
 }
 async function api(path,method='GET',body,status=200){
   ensure(/^\/(?:content\/products(?:[/?]|$)|media$|auth\/(?:me|logout)$)/.test(path))
   const name=method+' '+path.split('?')[0].replace(/[0-9A-HJKMNP-TV-Z]{26}/g,'item')
   const response=await send(name,'/_emdash/api'+path,method,body,status)
   const result=response.json()
   if(response.status<300)ensure(result.success)
   return result.data
 }
 const request=(label,path,{status=200,headers={}}={})=>{
   ensure(/^\/(?:api\/catalogue\.json\?|_image\?|_emdash\/api\/media\/file\/)/.test(path))
   return send(label,path,'GET',undefined,status,{...headers,'X-Trial-View':'visitor'})
 }
 async function upload(){
   const bytes=Uint8Array.from(atob(base64),x=>x.charCodeAt(0))
   const form=new FormData()
   form.set('file',new Blob([bytes],{type:'image/jpeg'}),'sample-colour.jpg')
   form.set('deduplicate','false')
   const {item}=await api('/media','POST',form,[200,201])
   ensure(item.status==='ready')
   return {item,bytes}
 }
 button.addEventListener('click',async e=>{
   if(!e.isTrusted||button.disabled||self!==top||!isSecureContext)return
   button.disabled=true
   data.start=Date.now()
   try{
     const me=await api('/auth/me')
     ensure(me.role===50&&me.email==='operator-6a@example.invalid')
     signed=true
     await journey({api,request,record,upload})
     const prior=await api('/content/products/trial-edit')
     const id=prior.item.id
     ensure(prior.item.status==='draft'&&prior.item.data.code==='SAMPLE-EDIT'&&/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id))
     const path='/_emdash/api/content/products/'+id
     const pair=await Promise.allSettled(['甲','乙'].map(x=>send('simultaneous save',path,'PUT',{_rev:prior._rev,data:{title_zh:'並行樣品'+x}},[200,409])))
     ensure(pair.every(r=>r.status==='fulfilled'))
     const ok=pair.filter(r=>r.value.status===200)
     const blocked=pair.filter(r=>r.value.status===409)
     const after=await api('/content/products/'+id)
     ensure(ok.length===1&&blocked.length===1&&after.item.status==='draft'&&after.item.data.title_zh===ok[0].value.json().data.item.data.title_zh)
     record('single committed editor',{accepted:1,blocked:1,consistent:true})
     data.complete=true
   }catch{data.failed=data.rows.length}
   finally{
     if(signed)try{
       await api('/auth/logout','POST',{})
       await api('/auth/me','GET',undefined,401)
       data.logout=true
     }catch{}
     data.end=Date.now()
     const link=document.createElement('a')
     link.download='P6A-operator-check-9a74.json'
     link.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}))
     link.textContent='下載匿名檢查紀錄'
     button.replaceWith(link)
     text.textContent=data.complete&&data.logout?'已完成驗收及登出。請回覆「驗收完成」。':'已停在第 '+(data.failed??data.rows.length)+' 項。請回覆項次，不要重試。'
     link.click()
   }
 },{once:true})
}

export async function stageQA(input){
 const bytes=await fixture('sample-colour.jpg')
 assert.equal(bytes.length,113793)
 const trial=adminJourney.toString()
   .replace('Buffer.isBuffer(bytes)','bytes instanceof Uint8Array')
   .replace('bytes.equals(file.bytes)','bytes.length===file.bytes.length&&bytes.every((v,i)=>v===file.bytes[i])')
   .replace("const meta=await sharp(image.bytes).metadata()","const bitmap=await createImageBitmap(new Blob([image.bytes])); const meta={width:bitmap.width,format:String.fromCharCode(...image.bytes.slice(8,12)).toLowerCase()}; bitmap.close()")
   .replace('const code=',"const ensure=(ok)=>{if(!ok)throw Error()}; const mediaKey="+String(mediaKey)+"; const variant=(href,w,q)=>'/_image?'+new URLSearchParams({href,w,q,f:'webp',fit:'scale-down'}); const code=")
 const script='('+runTest.toString()+')('+trial+','+String(mediaKey)+','+JSON.stringify(bytes.toString('base64'))+')'
 assert(!script.includes('sharp(')&&!script.includes('Buffer.')&&!script.includes('</script>'))
 new Function(script)
 const doc='<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>6A 後台驗收</title><main><small>HENRY WEB STUDIO · 6A</small><h1>私有站後台驗收</h1><p role="status">以目前的通行金鑰工作階段測試一件新合成商品、一張合成圖、雙語發布、撤回及兩次同步儲存。約需一分鐘，結束後會登出並下載只含檢查結果的 JSON。原有 175 件商品不會更動。</p><button>開始驗收並下載匿名結果</button></main><style nonce="QA_NONCE">body{font:18px/1.75 system-ui;color:#16344a;background:#f0f6f6}main{max-width:570px;margin:9vh auto;padding:24px}button{font:inherit;color:white;background:#135550;padding:12px 18px;border:0;border-radius:8px}button:disabled{opacity:.5}</style><script nonce="QA_NONCE">'+script+'</script></html>'
 const lines=[
 "if(request.method==='GET'&&url.pathname==='/_emdash/qa-6a'&&!url.search){",
 " const nonce=crypto.randomUUID()",
 " return new Response("+JSON.stringify(doc)+".replaceAll('QA_NONCE',nonce),{headers:{",
 " 'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow, noarchive',",
 " 'Referrer-Policy':'same-origin','X-Content-Type-Options':'nosniff','Content-Security-Policy':\"default-src 'none'; script-src 'nonce-\"+nonce+\"'; style-src 'nonce-\"+nonce+\"'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'\"}})",
 "}",
 "if(request.method==='GET'&&request.headers.get('x-trial-view')==='visitor'&&",
 "   (url.pathname==='/_image'||url.pathname.startsWith('/_emdash/api/media/file/')||url.pathname==='/api/catalogue.json')){",
 " request=new Request(request); request.headers.delete('cookie');request.headers.delete('x-trial-view')",
 "}",
 "const denied = authBoundary(request,"
 ]
 const original=input.toString()
 assert(original.includes('const denied = authBoundary(request,'))
 return Buffer.from(original.replace('const denied = authBoundary(request,',()=>lines.join('\n      ')))
}
