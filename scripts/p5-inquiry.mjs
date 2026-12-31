import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {schema} from './p5-inquiry-install.mjs'
import {submit,purgeInquiry} from '../src/inquiry/submit.ts'
import {configuration,verifyURL,mailURL,lineURL} from '../src/inquiry/notify.ts'
import {photoGuard} from '../src/images/guard.ts'

const report={start:new Date().toISOString(),transport:'injected, no fetch',store:'SQLite :memory:',checks:[]}
const pass=check=>{console.log(check);report.checks.push(check)}
const origin='https://local.example.invalid'
const url=origin+'/api/inquiry-send/'
const e={
  INQUIRY_MODE:'live',INQUIRY_ORIGIN:origin,INQUIRY_HASH_KEY:'dummy'.repeat(8),TURNSTILE_SITE_KEY:'site',TURNSTILE_SECRET:'secret',
  BREVO_API_KEY:'brevo',INQUIRY_FROM:'from@example.invalid',INQUIRY_TO:'office@example.invalid',
  LINE_CHANNEL_ACCESS_TOKEN:'line',LINE_TO:'U'+'1'.repeat(32)
}
const config=configuration(new URL(url),false,e)
assert.equal(config.mode,'live')
for (const k of Object.keys(e)) assert.equal(configuration(new URL(url),false,{...e,[k]:undefined}),null)
assert.equal(configuration(new URL(url),true,e),null)
assert.equal(configuration(new URL(url),false,{...e,INQUIRY_MODE:'mock'}),null)
assert.equal(configuration(new URL('http://localhost'),false,{INQUIRY_MODE:'mock'}),null)
assert.equal(configuration(new URL('https://another.example.invalid'),false,e),null)
const noLine=configuration(new URL(url),false,{...e,INQUIRY_LINE:'off',LINE_TO:undefined})
assert.equal(noLine.line,undefined)
pass('Fail closed for every missing setting, non-production, mock on public hostname, origin mismatch and explicit LINE off')
{
  const trial = new URL('https://chia-lin-trial-p6a.henry-web-studio.workers.dev/contact/')
  const access = {INQUIRY_MODE:'access',INQUIRY_ORIGIN:trial.origin,INQUIRY_HASH_KEY:e.INQUIRY_HASH_KEY,
    TURNSTILE_SITE_KEY:e.TURNSTILE_SITE_KEY,TURNSTILE_SECRET:e.TURNSTILE_SECRET,
    INQUIRY_DELIVERY:JSON.stringify({team:'example.cloudflareaccess.com',audience:'f'.repeat(64),
      INQUIRY_FROM:e.INQUIRY_FROM,INQUIRY_TO:e.INQUIRY_TO,BREVO_API_KEY:'x'.repeat(24),
      LINE_TO:e.LINE_TO,LINE_CHANNEL_ACCESS_TOKEN:'y'.repeat(40)})}
  const trialConfig=configuration(trial,false,access)
  assert.ok(trialConfig.access&&trialConfig.site===config.site&&trialConfig.secret===config.secret)
  for(const name of Object.keys(access))assert.equal(configuration(trial,false,{...access,[name]:undefined}),null)
  assert.equal(configuration(trial,false,access,true),null)
  pass('Private form requires Access and both widget settings, without public media')
}
const product={code:'QA-1',selectionVersion:'a'.repeat(32),productId:'A1',wpId:21,title:'同名測試',spec:'測試包'}
const selection={code:'QA-1',productId:'A1',wpId:21,selectionVersion:product.selectionVersion,qty:2}
const contact={company:'Co',name:'Sample',email:'test@example.invalid',phone:'（０２） ００００－００００ # ３',message:'mock-only\n<content>'}
const body={kind:'products',lang:'en',token:'verification',website:'',contact,items:[selection]}
const headers={origin,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.20','Sec-Fetch-Site':'same-origin'}
const good={success:true,action:'inquiry',hostname:new URL(origin).hostname}
const read=async lang=>({lang,items:[lang==='en'?{...product,title:'Example',spec:'Package'}:product]})
const respond=(status=200,headers={})=>Response.json({messageId:'message'},{status,headers})
function lab(overrides={}) {
  const sql=new DatabaseSync(':memory:')
  sql.exec(schema);sql.exec(schema)
  const statements=[]
  const db={
    prepare(s){return {bind(...args) {
      return {first:async()=>{
        statements.push(s)
        if (overrides.dbFailure?.(s)) throw Error('injected')
        return sql.prepare(s).get(...args) ?? null
      }}
    }}},
    batch(q){return Promise.all(q.map(x=>x.first()))}
  }
  const calls={verify:[],email:[],line:[]}
  const send=async (url,opts)=>{
    const op=({[verifyURL]:'verify',[mailURL]:'email',[lineURL]:'line'})[url]
    if (!op) throw Error('not supported')
    const call={body:JSON.parse(opts.body),headers:opts.headers,method:opts.method,redirect:opts.redirect,signal:!!opts.signal}
    calls[op].push(call)
    return overrides[op]?overrides[op](call,calls[op].length):op==='verify'?Response.json(good):respond(op==='email'?201:200)
  }
  const run=async(patch={},time=1000,opts={})=>{
    const request=new Request(opts.url||url,{method:'POST',headers:{...headers,...opts.headers},
      body:opts.raw??JSON.stringify({...body,...patch})})
    const res=await submit(request,overrides.config===undefined?config:overrides.config,db,overrides.read||read,send,time)
    assert.ok(res.headers.get('Cache-Control').includes('no-store'))
    const json=await res.json()
    assert.ok(Object.keys(json).every(k=>['success','code','receipt','mock'].includes(k)))
    return {...json,status:res.status}
  }
  const entries=()=>sql.prepare('SELECT * FROM chia_inquiry').all()
  return {db,sql,entries,run,calls,statements}
}
{
  const {calls,run}=lab()
  for(const patch of [{kind:'contact'},{items:[]},{items:[selection,selection]},{lang:'EN'},
    {extra:true},{items:[{...selection,title:'spoof'}]},{items:[{...selection,qty:10000}]},
    {items:[{...selection,qty:'2'}]},{items:[{...selection,qty:0}]},{items:Array(51).fill(selection)},
    ...[{email:'one@example.invalid\r\nBcc:two@example.invalid'},{message:' '.repeat(3)},
    {message:'x'.repeat(4001)},{company:'x'.repeat(161)},{phone:'123'},{name:'\nName'},{to:'untrusted'}]
      .map(p=>({contact:{...contact,...p}}))]) assert.equal((await run(patch)).status,400)
  for(const p of [{website:'bot'},{consent:false},{token:''},{token:'a'.repeat(2049)}])
    assert.equal((await run(p)).status,403)
  for(const h of [{origin:'null'},{origin:'https://untrusted.invalid'},{'Sec-Fetch-Site':'cross-site'},{'CF-Connecting-IP':''}])
    assert.equal((await run({},1000,{headers:h})).status,403)
  assert.equal((await run({},1000,{url:url+'?token=x'})).status,403)
  assert.equal((await run({},1000,{headers:{'Content-Type':'text/plain'}})).status,415)
  assert.equal((await run({},1000,{raw:'invalid'})).status,400)
  assert.equal((await run({},1000,{raw:'x'.repeat(40961)})).status,413)
  assert.equal(calls.verify.length,0)
  assert.equal((await lab({config:null}).run()).code,'closed')
  pass('Strict shape, byte ceiling, headers, consent, honeypot, field lengths and recipient injection rejected before transport')
}
{
  for(const patch of [{success:false},{action:'other'},{hostname:'untrusted.invalid'}]){
    const l=lab({verify:()=>Response.json({...good,...patch})})
    assert.equal((await l.run()).status,403); assert.equal(l.calls.email.length,0)
  }
  const down=lab({verify:()=>respond(500)})
  assert.equal((await down.run()).status,503); assert.equal(down.calls.email.length,0)
  const l=lab()
  for(const p of [{wpId:22},{productId:'other'},{selectionVersion:'0'.repeat(32)},{code:'qa-1'}])
    assert.equal((await l.run({items:[{...selection,...p}]})).status,422)
  assert.equal(l.calls.email.length,0)
  for(const read of [
    async lang=>({lang,items:[]}),
    async lang=>({lang,items:[product,product]}),
    async lang=>({lang,items:[lang==='zh'?{...product,selectionVersion:'0'.repeat(32)}:product]})
  ]) assert.equal((await lab({read}).run()).status,422)
  assert.equal((await lab({read:()=>{throw Error()}}).run()).status,503)
  pass('Turnstile success, hostname and action enforced, outage, stale IDs, reused code, unpublished, duplicate or changed bilingual product prevented')
}
{
  const l=lab()
  const a=await l.run()
  assert.ok(a.success)
  report.firstEnglishD1StatementsExcludingCatalogue=l.statements.length
  const b=await l.run({token:'fresh'})
  assert.equal(a.receipt,b.receipt)
  assert.equal(l.calls.email.length,1);assert.equal(l.calls.line.length,1)
  const {verify:[v],email:[m],line:[n]}=l.calls
  for(const p of [v,m,n]) { assert.equal(p.method,'POST'); assert.equal(p.redirect,'error'); assert.ok(p.signal) }
  assert.deepEqual(v.body,{secret:e.TURNSTILE_SECRET,response:body.token,remoteip:headers['CF-Connecting-IP']})
  const key=m.body.headers.idempotencyKey
  assert.match(key,/^[a-f0-9-]{36}$/)
  assert.equal(a.receipt,'CL-19700101-001')
  assert.equal(l.entries()[0].receipt,a.receipt+':'+key)
  for(const v of [m.body.subject,m.body.htmlContent,m.body.textContent,JSON.stringify(n.body)]) {
    assert.ok(v.includes(a.receipt)&&!v.includes(key))
  }
  assert.deepEqual(m.body.to,[{email:e.INQUIRY_TO}]); assert.equal(m.body.sender.email,e.INQUIRY_FROM)
  assert.equal(m.body.replyTo.email,contact.email)
  assert.match(m.body.textContent,/品號 QA-1 · 同名測試 · 測試包 × 2/); assert.equal(m.headers['api-key'],e.BREVO_API_KEY)
  assert.doesNotMatch(m.body.htmlContent+m.body.textContent,/已同意聯絡用途/)
  assert.match(m.body.htmlContent,/&lt;content&gt;/)
  assert.doesNotMatch(m.body.htmlContent,/<content>|<img|<script/)
  assert.ok(m.body.htmlContent.includes('同名測試')&&m.body.htmlContent.includes('× 2'))
  assert.equal(n.body.messages[0].type,'flex')
  assert.equal(n.body.messages[0].contents.type,'bubble')
  assert.equal(n.headers['X-Line-Retry-Key'],key); assert.equal(n.body.to,e.LINE_TO)
  assert.ok(m.body.textContent.includes('【詢價品項】共 1 項'))
  assert.ok(m.body.textContent.includes('【留言內容】\n'+contact.message))
  assert.equal(n.body.messages[0].altText,'【嘉林藥品】商品詢價 '+a.receipt+'\n共 1 項。請查收公司信箱。')
  const persisted=JSON.stringify([l.entries(),l.sql.prepare('SELECT * FROM chia_inquiry_limit').all(),n.body,a])
  assert.match(JSON.stringify(n.body),/QA-1/)
  assert.ok(!JSON.stringify([l.entries(),a]).includes('QA-1'))
  for (const term of ['mock-only',contact.name,contact.email,'0000-0000',headers['CF-Connecting-IP'],body.token])
    assert.ok(!persisted.includes(term))
  assert.equal((await l.run({},1000+86401)).status,200)
  assert.ok(l.entries()[0].receipt.startsWith('CL-19700102-001:'))
  await purgeInquiry(l.db,200000)
  assert.equal(l.entries().length,0)
  assert.equal(l.sql.prepare('SELECT COUNT(*) n FROM chia_inquiry_limit').get().n,0)
  pass('Server-generated mail and LINE payloads, fixed destinations, replay, privacy, expiry and purge')
}
{
  const products=Array.from({length:5},(_,i)=>({...product,code:'SKU-'+i,wpId:i+1,productId:'ID'+i,
    title:'商品 '+i,spec:'規格 '+i,photo:'/_emdash/api/media/file/photo-'+i+'.webp'}))
  const selected=products.map(({code,productId,wpId,selectionVersion},i)=>({code,productId,wpId,selectionVersion,qty:i+2}))
  async function render(isPublic,rows=products) {
    const l=lab({config:configuration(new URL(url),false,e,isPublic),read:async lang=>({lang,items:rows})})
    assert.ok((await l.run({items:selected.slice(0,rows.length)})).success)
    const mail=l.calls.email[0].body
    const card=l.calls.line[0].body.messages[0]
    return {html:mail.htmlContent,line:JSON.stringify(card),text:mail.textContent,alt:card.altText}
  }
  const {html,line,text,alt}=await render(true)
  assert.equal(html.match(/<img /g)?.length,5)
  assert.equal(line.match(/"type":"image"/g)?.length,3)
  for(const [i,row] of products.entries()) {
    const src=new URL('/_image?'+new URLSearchParams({href:row.photo,w:'96',q:'85',f:'jpeg',fit:'scale-down'}),origin)
    assert.equal(photoGuard(src),undefined)
    assert.equal(photoGuard(new URL(src.href+'&h=200')).status,400)
    assert.equal(photoGuard(new URL(src.href.replace('w=96','w=192'))).status,400)
    assert.ok(html.includes(src.href.replaceAll('&','&amp;'))&&html.includes(row.title)&&text.includes(row.title))
    for(const value of [src.href,row.title,row.code,row.spec,'× '+(i+2)])assert.equal(line.includes(value),i<3)
  }
  assert.match(line,/另有 2 項，詳見 Email/)
  assert.match(line,/聯絡人　S＊/)
  assert.doesNotMatch(alt,/SKU-|商品 0|聯絡人|_image/)
  assert.doesNotMatch(text,/_image/)
  const hidden=await render(false)
  assert.doesNotMatch(hidden.html+hidden.line,/_image|photo-|<img|"type":"image"/)
  assert.match(hidden.line,/SKU-2/)
  const missing=await render(true,[{...products[0],photo:''},{...products[1],photo:'https://bad.invalid/x.jpg'},
    {...products[2],photo:products[2].photo+'?secret=invalid'}])
  assert.doesNotMatch(missing.html+missing.line,/bad.invalid|secret=|另有|<img|"type":"image"/)
  assert.match(missing.line,/商品 2/)
  pass('Published thumbnails only, five email rows, three LINE rows, masked contact, safe private and missing photo fallback')
}
{
  for(const exhausted of [false,true]) {
    const l=lab()
    const initial=await l.run()
    if(exhausted)l.sql.exec("UPDATE chia_inquiry SET attempts=4,email='unknown',line='failed'")
    const ins=l.sql.prepare('INSERT INTO chia_inquiry(fingerprint,receipt,expires,lease) VALUES(?,?,?,0)')
    for(let i=0;i<201;i++)ins.run('older'+i,'old'+i,10+i)
    const next=await l.run({},1000+86400)
    assert.ok(next.success && next.receipt!==initial.receipt)
    const row=l.entries().find(r=>r.receipt.startsWith(next.receipt+':'))
    assert.equal(row.expires,1000+2*86400)
    assert.equal(row.attempts,1)
    assert.equal(row.email,'accepted')
    assert.equal(row.line,'accepted')
    assert.equal((await l.run({},1001+86400)).receipt,next.receipt)
    assert.equal(l.calls.email.length,2)
    assert.equal(l.calls.line.length,2)
  }
  pass('Expired success and exhausted leases atomically rotate under a 201-row backlog, then deduplicate again')
}
{
  const l=lab({config:noLine})
  assert.ok((await l.run({items:[],kind:'contact'})).success)
  assert.equal(l.calls.line.length,0); assert.equal(l.entries()[0].line,'disabled')
  assert.match(l.calls.email[0].body.subject,/一般聯絡/)
  const general=lab()
  const generalResult=await general.run({lang:'zh',items:[],kind:'contact'})
  assert.equal(generalResult.success,true)
  assert.doesNotMatch(general.calls.email[0].body.textContent,/詢價品項/)
  assert.equal(general.calls.line[0].body.messages[0].altText,'【嘉林藥品】一般聯絡 '+generalResult.receipt+'\n請查收公司信箱。')
  const limit=lab({verify:()=>Response.json({success:false})})
  const codes=await Promise.all(Array.from({length:16},async()=> (await limit.run()).status))
  assert.equal(codes.filter(s=>s===429).length,4)
  assert.equal(limit.calls.verify.length,12)
  assert.equal((await limit.run({},1601)).status,403)
  pass('Contact only, explicit email only, atomic IP limit before verification and reset')
}
{
  for(const [status,expected] of [[400,'failed'],[429,'failed'],[503,'unknown'],[409,'unknown'],[null,'unknown']]) {
    const l=lab({email:(call,n)=>{if (n===1 && !status) throw Error('timeout');return respond(n===1?status:201)}})
    const first=await l.run()
    assert.equal(first.code,expected);assert.equal(l.calls.line.length,0)
    assert.equal((await l.run({},1001)).code,'processing')
    const retry=await l.run({},1046)
    assert.equal(retry.receipt,first.receipt);assert.ok(retry.success)
    assert.deepEqual(l.calls.email[0],l.calls.email[1])
    assert.equal(l.calls.line.length,1)
  }
  const l=lab({email:()=>respond(503)})
  for(const t of [1000,1050,1100,1150]) assert.equal((await l.run({},t)).code,'unknown')
  assert.equal((await l.run({},1250)).code,'manual')
  assert.equal((await l.run({},84000)).code,'manual')
  assert.equal(l.calls.email.length,4)
  const late=lab({email:()=>respond(503)})
  await late.run()
  assert.equal((await late.run({},1600)).code,'manual')
  assert.equal(late.calls.email.length,1)
  const duplicate=lab({email:()=>Response.json({code:'duplicate_parameter'},{status:400})})
  assert.equal((await duplicate.run()).code,'unknown')
  assert.equal(duplicate.calls.line.length,0)
  pass('Provider rejection, quota, timeout, conflict, 5xx and recovery with same provider key, four-attempt and 10 minute cutoffs')
}
{
  const l=lab({line:(_,n)=>n===1?respond(503):respond(409,{'x-line-accepted-request-id':'previous'})})
  assert.ok((await l.run()).success)
  assert.deepEqual(l.calls.line[0],l.calls.line[1])
  assert.equal(l.entries()[0].line,'accepted')
  const p=lab({line:(_,n)=>n===1?respond(401):respond()})
  assert.ok((await p.run()).success)
  assert.equal(p.entries()[0].line,'failed')
  assert.ok((await p.run({},1046)).success)
  assert.equal(p.calls.email.length,1)
  assert.equal(p.entries()[0].line,'accepted')
  const q=lab({line:()=>respond(409)})
  assert.ok((await q.run()).success)
  assert.equal(q.entries()[0].line,'unknown')
  const earlier=lab({line:(_,n)=>respond(n<=2?503:401)})
  assert.ok((await earlier.run()).success)
  assert.ok((await earlier.run({},1046)).success)
  assert.equal(earlier.calls.line.length,3)
  assert.equal(earlier.entries()[0].line,'unknown')
  assert.equal(earlier.calls.email.length,1)
  pass('LINE accepted replay header, rejection with independent retry, ambiguous 409 never treated as accepted')
}
{
  let crash=true
  const l=lab({dbFailure:s=>s.startsWith('UPDATE chia_inquiry SET email')&&crash})
  assert.equal((await l.run()).code,'unknown')
  crash=false
  assert.ok((await l.run({},1046)).success)
  assert.deepEqual(l.calls.email[0],l.calls.email[1])
  const down=lab({dbFailure:()=>true})
  assert.equal((await down.run()).code,'unavailable');assert.equal(down.calls.email.length,0)
  pass('State write lost after email acceptance retains retry key and D1 outage blocks sending')
}
{
  const l=lab()
  const before=Date.parse('2026-12-30T15:59:55Z')/1000
  const send=(i,time=before)=>l.run({contact:{...contact,message:'order '+i}},time)
  const batch=await Promise.all([1,2,3].map(i=>send(i)))
  assert.deepEqual(batch.map(x=>x.receipt).sort(),['CL-20261230-001','CL-20261230-002','CL-20261230-003'])
  assert.equal((await send(1,before+5)).receipt,batch[0].receipt)
  assert.equal((await send(4,before+5)).receipt,'CL-20261231-001')
  const legacy=lab()
  const first=await legacy.run({},before)
  legacy.sql.exec("UPDATE chia_inquiry SET receipt=substr(receipt,instr(receipt,':')+1)")
  assert.equal((await legacy.run({},before+1)).receipt,first.receipt)
  assert.equal(legacy.calls.email.length,1)
  const high=lab()
  high.sql.prepare("INSERT INTO chia_inquiry(fingerprint,receipt,expires,lease) VALUES('seed','CL-20261230-999:seed',?,0)").run(before+300)
  assert.equal((await high.run({},before)).receipt,'CL-20261230-1000')
  pass('Concurrent Taipei numbering, midnight replay, prior UUID and four-digit overflow')
}
report.end=new Date().toISOString()
if (!process.argv.includes('--no-report')) {
  mkdirSync(new URL('../evidence/5/',import.meta.url),{recursive:true})
  writeFileSync(new URL('../evidence/5/inquiry.json',import.meta.url),JSON.stringify(report,null,2)+'\n')
}
