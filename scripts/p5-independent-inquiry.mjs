// SQLite in memory, isolated Request objects and explicit test transport. Never fetch.
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {schema} from './p5-inquiry-install.mjs'
import {configuration,verifyURL,mailURL,lineURL} from '../src/inquiry/notify.ts'
const archived=process.argv[2]==='before'
assert(!process.argv[2]||archived)
const {expireReceipts,submit}=archived?await import('../.local/cloud-DOgcks/app/src/inquiry/submit.ts'):await import('../src/inquiry/submit.ts')

const origin='https://lab.example.invalid'
const cfg=configuration(new URL(origin),false,{
  INQUIRY_MODE:'live',INQUIRY_ORIGIN:origin,INQUIRY_HASH_KEY:'local'.repeat(8),TURNSTILE_SITE_KEY:'site',TURNSTILE_SECRET:'dummy',
  INQUIRY_FROM:'mock@example.invalid',INQUIRY_TO:'office@example.invalid',BREVO_API_KEY:'dummy',
  LINE_CHANNEL_ACCESS_TOKEN:'dummy',LINE_TO:'U'+'a'.repeat(32)
})
assert(cfg?.mode==='live'&&cfg.line)
const reports=new URL('../evidence/5/independent-inquiry-'+Date.now()+'.json',import.meta.url)
const sha=file=>createHash('sha256').update(fs.readFileSync(new URL((archived&&file!=='schema.sql'?'../.local/cloud-DOgcks/app':'..')+'/src/inquiry/'+file,import.meta.url))).digest('hex')
const report={started:new Date(),transport:'injected only',source:Object.fromEntries(['notify.ts','submit.ts','preview.ts','schema.sql'].map(f=>[f,sha(f)])),checks:[],complete:false}
const save=()=>!process.env.CHIA_NO_REPORT&&fs.writeFileSync(reports,JSON.stringify(report,null,2)+'\n')
const add=(name,data)=>{report.checks.push({name,...data});console.log(name,JSON.stringify(data));save()}
const body={lang:'zh',kind:'contact',items:[],contact:{company:'',name:'Example-QA',phone:'00000000',email:'user@example.invalid',message:'QA local test only'},token:'local-token',website:'',consent:true}
const product={code:'QA1',productId:'QA-1',wpId:234,selectionVersion:'d'.repeat(32)}
const quote={kind:'products',lang:'en',items:[{...product,qty:3}]}
const card={...product,title:'本機測試',spec:'合成規格'}
const success=()=>Response.json({messageId:'local'},{status:201})
function lab(opts={}){
  const db=new DatabaseSync(':memory:')
  db.exec(schema)
  const query=s=>({bind:(...v)=>({first:async()=>{
    const row=db.prepare(s).get(...v)
    if(opts.lostAck?.(s))throw Error('acknowledgement lost')
    return row
  }})})
  const binding={prepare:query,batch:async a=>Promise.all(a.map(async op=>({success:true,results:await op.first()})))}
  const mail=[],line=[],verify=[]
  const send=async(url,req)=>{
    assert(req.signal&&req.redirect==='error'&&req.method==='POST')
    if(url===verifyURL){
      verify.push(true)
      return Response.json({success:true,hostname:new URL(origin).hostname,action:'inquiry',...opts.challenge})
    }
    const isMail=url===mailURL
    assert(isMail||url===lineURL)
    const calls=isMail?mail:line
    const key=isMail?JSON.parse(req.body).headers.idempotencyKey:req.headers['X-Line-Retry-Key']
    assert(key)
    calls.push({key,body:JSON.parse(req.body)})
    return (isMail?opts.email:opts.line)?.(calls.length)??(isMail?success():Response.json({}))
  }
  const read=async lang=>({lang,items:[lang==='zh'?card:{...card,title:'QA local'}]})
  async function request(t,patch={},headers={}){
    const req=new Request(origin+'/api/inquiry-send/',{method:'POST',headers:{origin,'content-type':'application/json','cf-connecting-ip':'192.0.2.1',...headers},body:JSON.stringify({...body,...patch})})
    const r=await submit(req,cfg,binding,read,send,t)
    const text=await r.text()
    assert.match(r.headers.get('cache-control'),/no-store/)
    assert(!text.includes('example.invalid'))
    return {status:r.status,...JSON.parse(text)}
  }
  return {db,binding,mail,line,verify,request,entries:()=>db.prepare('SELECT * FROM chia_inquiry').all()}
}
{
  const tests=[]
  const a=lab()
  for(const [patch,h,expected] of [[{token:''},{},403],[{website:'test'},{},403],[{consent:false},{},403],[{kind:'products'},{},400],[{}, {origin:'null'},403],[{}, {'content-encoding':'gzip'},415],[{...quote,items:[...quote.items,...quote.items]},{},400]]){
    const r=await a.request(1,patch,h)
    tests.push(r.status)
    assert.equal(r.status,expected)
  }
  assert.equal(a.verify.length,0)
  for(const challenge of [{action:'login'},{success:false},{hostname:'other.example.invalid'}]){
    const b=lab({challenge})
    const r=await b.request(1)
    assert(r.status===403&&!b.mail.length&&!b.line.length&&!b.entries().length)
    tests.push(r.status)
  }
  const stale=await a.request(1,{...quote,items:[{...quote.items[0],productId:'OLD'}]})
  assert(stale.status===422&&!a.mail.length&&!a.entries().length)
  add('validation',{denied:tests,changedItem:stale.status})
}
{
  const a=lab()
  const batch=await Promise.all(Array.from({length:8},(_,i)=>a.request(1,quote,{'cf-connecting-ip':'192.0.2.'+(i+1)})))
  const keys=new Set(batch.filter(x=>x.receipt).map(x=>x.receipt))
  assert.equal(keys.size,1)
  assert.equal(batch.filter(x=>x.status===429).length,3)
  assert(a.mail.length===1&&a.line.length===1&&a.entries().length===1)
  assert(a.mail[0].body.textContent.includes(card.spec)&&a.mail[0].body.textContent.includes(card.title))
  assert.deepEqual(a.mail[0].body.to,[{email:cfg.mail.to}])
  assert.equal(a.mail[0].key,a.line[0].key)
  const saved=JSON.stringify([a.line,a.entries(),a.db.prepare('SELECT * FROM chia_inquiry_limit').all()])
  for(const detail of [...Object.values(body.contact),body.token,card.title,'192.0.2.'])if(detail)assert(!saved.includes(detail))
  add('concurrent bilingual quote',{statuses:batch.map(x=>x.status),receipts:keys.size,email:a.mail.length,line:a.line.length,persistedContact:false})
}
{
  const a=lab()
  const first=await a.request(1)
  for(let i=0;i<101;i++)a.db.prepare('INSERT INTO chia_inquiry(fingerprint,receipt,expires,lease) VALUES(?,?,0,0)').run('f'+i,'r'+i)
  const second=await a.request(86402)
  const reused=second.receipt===first.receipt
  const current=a.entries().filter(r=>r.expires>86402)
  add('receipt expiration behind 101 older rows',{statuses:[first.status,second.status],reused,email:a.mail.length,line:a.line.length,rowsAfter:a.entries().length,current:current.length,
    renewed:second.success&&!reused&&a.mail.length===2&&a.line.length===2&&current.length===1&&current[0].attempts===1})
  await expireReceipts('17 * * * *',{DB:a.binding,INQUIRY_MODE:'live'})
  assert.equal(a.entries().length,0)
}
{
  let ack=true
  const a=lab({lostAck:s=>{if(ack&&s.startsWith('UPDATE chia_inquiry SET email')){ack=false;return true}}})
  const one=await a.request(1)
  assert(one.code==='unknown'&&a.entries()[0].email==='accepted'&&!a.line.length)
  const two=await a.request(5)
  assert(two.success&&!a.line.length)
  const three=await a.request(47)
  assert(three.success&&a.mail.length===1&&a.line.length===1&&a.entries()[0].line==='accepted')
  assert(one.receipt===two.receipt&&one.receipt===three.receipt)
  add('email committed but acknowledgement lost',{statuses:[one.status,two.status,three.status],sameReceipt:true,email:a.mail.length,lineAfterWait:a.line.length,lineOnEarlyReplay:0})
}
{
  const gate=Promise.withResolvers(),entered=Promise.withResolvers()
  const a=lab({email:n=>{if(n===1){entered.resolve();return gate.promise}return success()}})
  const pending=a.request(1)
  await entered.promise
  const current=await a.request(47)
  gate.resolve(new Response(null,{status:503}))
  const old=await pending
  assert(current.success&&old.code==='unknown'&&current.receipt===old.receipt)
  assert.equal(a.entries()[0].email,'accepted')
  assert.deepEqual(a.mail[0],a.mail[1])
  assert.equal(a.line.length,1)
  add('late result after lease reassignment',{old:old.status,current:current.status,sameProviderKey:true,emailCalls:a.mail.length,lineCalls:a.line.length,state:a.entries()[0].email})
}
{
  const a=lab({line:n=>new Response(null,{status:n<=2?503:401})})
  const first=await a.request(1),after=a.entries()[0].line
  const next=await a.request(47)
  assert(first.success&&next.success&&a.mail.length===1&&a.line.length===3)
  add('LINE unknown followed by refusal',{statuses:[first.status,next.status],states:[after,a.entries()[0].line],mailCalls:a.mail.length,lineCalls:a.line.length,providerKeys:new Set(a.line.map(c=>c.key)).size})
}
report.archived=archived
assert.equal(report.checks[2].renewed,!archived)
assert.deepEqual(report.checks.at(-1).states,['unknown',archived?'failed':'unknown'])
report.complete=true
report.ended=new Date()
save()
console.log(reports.pathname.split('/').at(-1))
