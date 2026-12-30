// Private bootstrap only. This module is never included in the normal application.
import {createRemoteJWKSet, jwtVerify} from 'jose'

export function makeGate(team,audience,keys){
  const issuer='https://'+team
  const publicKeys=keys??createRemoteJWKSet(new URL(issuer+'/cdn-cgi/access/certs'),{timeoutDuration:4000})
  return async function(req,environment){
    const uri=new URL(req.url)
    const h=req.headers
    if(uri.protocol!=='https:'||uri.search||h.has('authorization')||h.has('X-Chia-Setup')||
        !h.has('Cf-Access-Jwt-Assertion')||!/^([a-z0-9-]+)\.cloudflareaccess\.com$/.test(team)||
        !/^[0-9a-f]{64}$/.test(audience))return null
    if(uri.pathname!=='/_emdash/admin/setup'&&
       (h.get('sec-fetch-site')!=='same-origin'||h.get('x-emdash-request')!=='1'))return null
    if(req.method==='POST'&&(h.get('origin')!==uri.origin||!h.get('content-type')?.startsWith('application/json')))return null
    try{
      const {payload}=await jwtVerify(h.get('Cf-Access-Jwt-Assertion'),publicKeys,{
        issuer,audience,algorithms:['RS256'],requiredClaims:['exp','iat','sub','email']})
      if(payload.type!=='app'||typeof payload.sub!=='string'||!payload.sub||
        typeof payload.email!=='string'||!payload.email.includes('@')||
        !Number.isFinite(payload.iat)||payload.iat>Date.now()/1000+10)return null
    }catch{return null}
    const copy=new Request(req)
    copy.headers.delete('Cf-Access-Jwt-Assertion')
    copy.headers.set('X-Chia-Setup',environment.CHIA_SETUP_SECRET)
    return copy
  }
}
function runSetup(){
  const action=document.querySelector('button')
  const detail=document.querySelector('#note')
  let step=1
  let last='開始'
  async function api(path,payload){
    last=path||'setup'
    const t=performance.now()
    const response=await fetch('/_emdash/api/setup'+path,{method:payload?'POST':'GET',credentials:'same-origin',cache:'no-store',
      headers:{'X-EmDash-Request':'1','Content-Type':'application/json'},redirect:'error',
      ...(payload?{body:JSON.stringify(payload)}:{})})
    last+=' HTTP '+response.status+' · '+Math.round(performance.now()-t)+' ms'
    if(!response.ok){
      const error=(await response.text()).match(/(?:error[: ]*|error code: |cf-error-code[^>]*>)(110[12]|1027|1015|1000)\b/i)
      if(error)last+=' · '+error[1]
      throw Error()
    }
    const reply=await response.json()
    if(!reply.success)throw Error()
    return reply.data
  }
  action.addEventListener('click',async e=>{
    if(!e.isTrusted||action.disabled)return
    action.disabled=true
    try{
      if(step===1){
        detail.textContent='正在檢查資料庫，請勿重新整理。'
        const result=await api('/status')
        if(result.needsSetup!==true)throw Error()
        detail.textContent='狀態檢查成功。請在對話回覆「狀態成功」，等待資料庫核對完成再繼續。'
        action.textContent='核對完成，建立空站'
        step=2
      }else if(step===2){
        detail.textContent='正在建立空白網站，請稍候。'
        if(!(await api('',{title:'Private test catalogue',includeContent:false})).seedComplete)throw Error()
        detail.textContent='空站已建立。請使用 Windows Hello 或由你保管的金鑰，註冊測試管理員。'
        action.textContent='建立管理員通行金鑰'
        step=3
      }else{
        const result=await api('/admin',{email:'operator-6a@example.invalid',name:'Trial operator'})
        if(result.options.rp.id!==location.hostname||!isSecureContext)throw Error()
        last='裝置驗證'
        const c=await navigator.credentials.create({publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(result.options)})
        const {user}=await api('/admin/verify',{credential:c.toJSON()})
        if(user.role!==50)throw Error()
        action.remove()
        detail.textContent='管理員已建立。請回覆「金鑰完成」，不要提供任何代碼或憑證。'
        return
      }
      action.disabled=false
    }catch{
      action.remove()
      detail.textContent='已停止，請勿重試。請回報這一段狀態文字。'+last
    }
  })
}
export function setupPage(){
  const nonce=crypto.randomUUID()
  return new Response('<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>6A 私有初始化</title><style nonce="'+nonce+'">body{background:#f2f6f6;color:#13334a;font:18px/1.7 system-ui;margin:8vh auto;padding:24px;max-width:560px}small{color:#145a5b}h1{font-size:30px}button{font:inherit;padding:.6em 1.4em;background:#135550;color:#fff;border:0;border-radius:8px;cursor:pointer}button:disabled{opacity:.5}</style>'+
    '<main><small>HENRY WEB STUDIO · 6A</small><h1>私有測試站初始化</h1><p id="note" role="status">只會建立合成資料的測試站。請先檢查空白資料庫狀態，執行期間不要重新整理。</p><button>檢查資料庫狀態</button></main>'+
    '<script nonce="'+nonce+'">('+runSetup.toString()+')()</script></html>',
    {headers:{'Content-Type':'text/html; charset=utf-8','X-Robots-Tag':'noindex, nofollow, noarchive','Cache-Control':'private, no-store',
      'Content-Security-Policy':"default-src 'none'; connect-src 'self'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}})
}
