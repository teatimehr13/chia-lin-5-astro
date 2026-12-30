import { notificationThumb } from '../images/guard.ts'
import {createRemoteJWKSet, jwtVerify} from 'jose'

export type Config = {
  mode:'mock'|'live'
  publicPhotos?:boolean
  access?:{issuer:string;audience:string}
  origin:string
  key:string
  site:string
  secret:string
  mail:{ key:string; from:string; to:string }
  line?:{ token:string; to:string }
}
export type Contact = { company:string; name:string; phone:string; email:string; message:string }
export type State = 'accepted'|'failed'|'unknown'|'pending'|'disabled'
export type Transport = (url:string, init:RequestInit)=>Promise<Response>

export function address(value:string) {
  return value.length<=254 && !value.includes('..') &&
    /^[a-zA-Z0-9_+%-]+(?:\.[a-zA-Z0-9_+%-]+)*@[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)+$/.test(value)
}
export function configuration(url:URL, dev:boolean, variables:unknown, publicPhotos=false):Config|null {
  const e = variables as Record<string,string|undefined>
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  if (dev && local && e.INQUIRY_MODE==='mock') {
    return {mode:'mock', origin:url.origin, key:'local lab only', site:'',secret:'',
      mail:{key:'',from:'sender@example.invalid',to:'inbox@example.invalid'},
      line:e.INQUIRY_LINE==='off'?undefined:{token:'',to:'local'}}
  }
  if (dev || local || url.protocol!=='https:' || url.origin!==e.INQUIRY_ORIGIN) return null
  if (e.INQUIRY_MODE==='access') {
    if (publicPhotos || url.origin!=='https://chia-lin-trial-p6a.henry-web-studio.workers.dev') return null
    try {
      const {team,audience,BREVO_API_KEY:mailKey,INQUIRY_FROM:from,INQUIRY_TO:to,
        LINE_CHANNEL_ACCESS_TOKEN:token,LINE_TO:target}=JSON.parse(e.INQUIRY_DELIVERY??'')
      const key=e.INQUIRY_HASH_KEY
      if(!key || key.trim().length<32 || !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team) ||
        !/^[0-9a-f]{64}$/.test(audience) || !address(from) || !address(to) || !/^U[0-9a-f]{32}$/.test(target) ||
        !/^\S{20,}$/.test(mailKey) || !/^\S{32,}$/.test(token))return null
      return {mode:'live',origin:url.origin,key,site:'',secret:'',access:{issuer:'https://'+team,audience},
        mail:{key:mailKey,from,to},line:{token,to:target}}
    } catch {return null}
  }
  if(e.INQUIRY_MODE!=='live')return null
  const {INQUIRY_HASH_KEY:key, TURNSTILE_SITE_KEY:site, TURNSTILE_SECRET:secret,
    BREVO_API_KEY:mailKey, INQUIRY_FROM:from, INQUIRY_TO:to, LINE_CHANNEL_ACCESS_TOKEN:token, LINE_TO:target}=e
  if (!key || key.trim().length<32 || !site?.trim() || !secret?.trim() || !mailKey?.trim() ||
    !from || !address(from) || !to || !address(to)) return null
  let line
  if (e.INQUIRY_LINE!=='off') {
    if (!token?.trim() || !target || !/^[UCR][0-9a-f]{32}$/.test(target)) return null
    line={token,to:target}
  }
  return {mode:'live', origin:url.origin, publicPhotos, key, site, secret, mail:{key:mailKey,from,to}, line}
}

export const verifyURL='https://challenges.cloudflare.com/turnstile/v0/siteverify'
export const mailURL='https://api.brevo.com/v3/smtp/email'
export const lineURL='https://api.line.me/v2/bot/message/push'

function post(send:Transport,url:string,body:unknown,headers:Record<string,string>={}) {
  return send(url, { method:'POST', redirect:'error', signal:AbortSignal.timeout(5000),
    headers:{'Content-Type':'application/json', ...headers}, body:JSON.stringify(body) })
}

let accessKeys:{issuer:string;keys:ReturnType<typeof createRemoteJWKSet>}|undefined
export async function verify(config:Config, token:string, ip:string,send:Transport, assertion?:string|null) {
  if (config.mode==='mock') return token==='local-test'
  if(config.access) {
    if(token!=='access' || !assertion)return false
    const {issuer,audience}=config.access
    if(accessKeys?.issuer!==issuer)accessKeys={issuer,keys:createRemoteJWKSet(new URL('/cdn-cgi/access/certs',issuer))}
    try {
      const {payload}=await jwtVerify(assertion,accessKeys.keys,{issuer,audience,algorithms:['RS256'],requiredClaims:['exp','sub']})
      return payload.type==='app' && !!payload.sub
    } catch {return false}
  }
  const res=await post(send,verifyURL,{secret:config.secret,response:token,remoteip:ip})
  if (!res.ok) throw Error('verification unavailable')
  const v=await res.json() as {success?:boolean;hostname?:string;action?:string}
  return v.success===true && v.hostname===new URL(config.origin).hostname && v.action==='inquiry'
}

// All dynamic values are text. Keep the email self-contained for clients blocking images.
function escapeHtml(value:string) {
  return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    .replaceAll('"','&quot;').replaceAll("'",'&#39;').replaceAll('{','&#123;').replaceAll('}','&#125;')
}

type LineItem = {notification:string;qty:number;photo?:string}
type NoticeItem = {code:string;name:string;spec:string;qty:number;thumb:string}
const blue='#07577D'
const ink='#143249'

function emailHtml(subject:string, title:string, receipt:string, language:string, person:Contact, rows:NoticeItem[], test:boolean) {
  const esc=escapeHtml
  const table='<table role="presentation" cellpadding="0" cellspacing="0" width="100%" border="0" style="border-collapse:collapse;table-layout:fixed">'
  const heading=(s:string)=>`<h2 style="margin:0 0 10px;color:${blue};font-size:17px;line-height:26px">${s}</h2>`
  const rule='border-bottom:1px solid #e3ebef;vertical-align:top;padding:10px 0;'
  const items=rows.map(({code,name,spec,qty,thumb})=>{
    const details=`<span style="font-size:13px;color:#516f81">${esc(code)}</span><br><strong>${esc([name,spec].filter(Boolean).join(' · '))}</strong>`
    const product=thumb?`${table}<tr><td width="60" valign="middle" style="width:60px"><img src="${esc(thumb)}" alt="" width="48" height="48" style="display:block;object-fit:contain;border:0"></td><td>${details}</td></tr></table>`:details
    return `<tr><td style="${rule}padding-right:6px">${product}</td>
      <td align="right" style="${rule}vertical-align:middle;color:${blue}"><strong>× ${qty}</strong></td></tr>`
  }).join('')
  const fields=[['單位名稱',person.company||'—'],['姓名',person.name],['聯絡電話',person.phone],['Email',person.email]]
    .map(([label,value])=>`<tr><td width="82" style="${rule}width:82px;color:#516f81;font-size:14px">${label}</td><td style="${rule}">${esc(value)}</td></tr>`).join('')
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
  <body style="margin:0;background:#edf3f6;color:${ink}">
  ${table}<tr><td align="center" style="padding:20px 10px">
  <table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#fff;text-align:left;table-layout:fixed;border-radius:12px;font:15px/1.65 Arial,'Microsoft JhengHei',sans-serif;color:${ink};overflow-wrap:anywhere;word-break:break-word">
  <tr><td bgcolor="${blue}" style="padding:22px 24px;color:white;border-radius:12px 12px 0 0">
    <div style="font-size:14px;letter-spacing:2px;color:#c6ecf4">嘉林藥品${test?'　測試':''}</div>
    <h1 style="margin:7px 0 0;font-size:24px;line-height:32px;color:#fff">${title}通知</h1>
  </td></tr>
  <tr><td style="padding:15px 24px;background:#f1f8fa;color:#365e72;font-size:13px">受理編號　<span style="word-break:break-all;font-family:Consolas,monospace">${esc(receipt)}</span></td></tr>
  ${rows.length?`<tr><td style="padding:22px 24px 0">${heading('詢價品項　共 '+rows.length+' 項')}${table}<tr><td style="color:#516f81;font-size:13px;${rule}">品號、品名與規格</td><td align="right" width="60" style="width:60px;color:#516f81;font-size:13px;${rule}">數量</td></tr>${items}</table></td></tr>`:''}
  <tr><td style="padding:22px 24px 0">${heading('聯絡資料')}${table}${fields}</table></td></tr>
  <tr><td style="padding:22px 24px 24px">${heading('留言內容')}<div style="background:#f1f6f8;border-radius:6px;padding:15px 16px">${esc(person.message).replace(/\r?\n/g,'<br>')}</div></td></tr>
  <tr><td style="padding:16px 24px;border-top:1px solid #dce8ed;color:#516f81;font-size:13px">${test?'收件測試，無須回覆或出貨。':'直接回覆此信即可聯絡填表人。'}<br>表單語言　${language}　已同意聯絡用途</td></tr>
  </table></td></tr></table></body></html>`
}

// Keep full contact details, notes and the full list in email only.
function lineCard(title:string, receipt:string, rows:NoticeItem[], test:boolean, initial:string) {
  const count=rows.length
  const subject=(test?'【測試】':'')+'【嘉林藥品】'+title+' '+receipt
  const hint=test?'請查收測試信箱。':'請查收公司信箱。'
  const summary=count?'共 '+count+' 項。':''
  const label=(text:string,size:string,color:string,weight='regular')=>({type:'text',text,size,color,weight,wrap:true})
  const short=(text:string,max:number)=>Array.from(text).length>max?Array.from(text).slice(0,max-1).join('')+'…':text
  const items=rows.slice(0,3).map(({code,name,spec,qty,thumb})=>({
    type:'box',layout:'horizontal',spacing:'sm',alignItems:'center',contents:[
      ...(thumb?[{type:'image',url:thumb,size:'48px',aspectRatio:'1:1',aspectMode:'fit',flex:0}]:[]),
      {type:'box',layout:'vertical',flex:1,spacing:'xs',contents:[
        label(short(name||code,64),'sm',ink,'bold'),
        {...label(short([code,spec].filter(Boolean).join(' · '),56),'xs','#516F81'),maxLines:2}
      ]},
      {...label('× '+qty,'sm',blue,'bold'),flex:0,wrap:false}
    ]
  }))
  return {type:'flex',altText:subject+'\n'+summary+hint,contents:{
    type:'bubble',
    header:{type:'box',layout:'vertical',backgroundColor:blue,paddingAll:'20px',spacing:'sm',contents:[
      label(test?'嘉林藥品　測試':'嘉林藥品','sm','#C6ECF4','bold'),
      label(title+'通知','xl','#FFFFFF','bold')
    ]},
    body:{type:'box',layout:'vertical',paddingAll:'20px',spacing:'md',contents:[
      ...(count?[{type:'box',layout:'horizontal',contents:[
        label('詢價品項','md',ink),{...label('共 '+count+' 項','md',blue,'bold'),align:'end'}]},
        ...items,
        ...(count>3?[label('另有 '+(count-3)+' 項，詳見 Email','sm','#516F81')]:[]),
        {type:'separator',color:'#DCE8ED'}]:[]),
      ...(initial?[label('聯絡人　'+initial+'＊','sm',ink)]:[]),
      label('受理編號','sm','#516F81'),label(receipt,'sm',ink),
      {type:'separator',color:'#DCE8ED'},label(hint,'md',blue,'bold')
    ]}
  }}
}

export function receiptPrefix(now:number) {
  // Taiwan standard time (UTC+8), independent of the host's time zone.
  return 'CL-'+new Date((now+8*3600)*1000).toISOString().slice(0,10).replaceAll('-','')+'-'
}

export function notice(receipt:string, deliveryKey:string, lang:string, contact:Contact, rows:LineItem[], test=false, publicOrigin?:string) {
  const title=rows.length?'商品詢價':'一般聯絡'
  const language=lang==='en'?'English':'繁體中文'
  const subject=(test?'【測試】':'')+'【嘉林藥品】'+title+' '+receipt
  const products=rows.map(r=>r.notification.replace(/\s+/g,' ')+' × '+r.qty)
  const text=[subject,'表單語言 '+language+'　已同意聯絡用途','',
    '【聯絡資料】','單位名稱 '+(contact.company||'—'),'姓名 '+contact.name,'聯絡電話 '+contact.phone,
    'Email '+contact.email,'',
    ...(products.length?['【詢價品項】共 '+products.length+' 項',...products,'']:[]),
    '【留言內容】',contact.message].join('\n')
  const items=rows.map(({notification,qty,photo})=>{
    const [code,name='',...spec]=notification.replace(/\s+/g,' ').split(' · ')
    const path=photo && notificationThumb(photo)
    const thumb=publicOrigin && path ? publicOrigin+path : ''
    return {code,name,spec:spec.join(' · '),qty,thumb}
  })
  const initial=contact.name.match(/^([\p{L}])./u)?.[1]??''
  return {deliveryKey, subject, text, reply:contact.email, html:emailHtml(subject,title,receipt,language,contact,items,test),
    card:lineCard(title,receipt,items,test,initial)}
}

export async function deliver(channel:'email'|'line', config:Config, message:ReturnType<typeof notice>,
  send:Transport):Promise<State> {
  const {mail,line}=config
  if (channel==='line' && !line) return 'disabled'
  try {
    if (channel==='email') {
      const res=await post(send,mailURL,{sender:{email:mail.from},to:[{email:mail.to}],replyTo:{email:message.reply},
        subject:message.subject,htmlContent:message.html,textContent:message.text,headers:{idempotencyKey:message.deliveryKey}},
        {'api-key':mail.key})
      if (res.status===201) {
        const {messageId}=await res.json() as {messageId?:string}
        if (typeof messageId==='string' && messageId.trim()) return 'accepted'
      }
      if (res.status===400) {
        const error=await res.json().catch(()=>null) as {code?:string}|null
        if(error?.code==='duplicate_parameter') return 'unknown'
      }
      return res.status>=400 && res.status<500 && ![408,409].includes(res.status)?'failed':'unknown'
    }
    // Only notify after email acceptance. No form contents or recipient supplied by the browser.
    const res=await post(send,lineURL,{to:line!.to,messages:[message.card]},
      {Authorization:'Bearer '+line!.token,'X-Line-Retry-Key':message.deliveryKey})
    if (res.status===200 || (res.status===409 && res.headers.get('x-line-accepted-request-id'))) return 'accepted'
    return res.status>=400 && res.status<500 && ![408,409].includes(res.status)?'failed':'unknown'
  } catch { return 'unknown' }
}

export const simulate:Transport=async url=>{
  if (url===mailURL) return Response.json({messageId:'local'},{status:201})
  if (url===lineURL) return Response.json({sentMessages:[{id:'local'}]})
  throw Error('No network transport')
}
