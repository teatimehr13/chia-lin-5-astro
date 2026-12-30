import {sweep,auditSQL,usageStatus,limits} from './p5-monitor.mjs'
import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {once} from 'node:events'

const now=Date.now(),minute=60000
const config={origin:'https://trial.example.invalid',mode:'live',plan:'free',
  account:'0'.repeat(32),db:'00000000-0000-0000-0000-000000000000',readToken:'dummy-read',
  mailToken:'dummy-send',from:'ops@example.invalid',to:'tester@example.invalid',accessId:'test',accessSecret:'dummy-access'}
const good={at:new Date(now).toISOString(),plan:'free',errors5xx:0,cpuFailures:0,cronFailures:0,
  ...Object.fromEntries(Object.keys(limits('free')).map(k=>[k,0]))}
const database=new DatabaseSync(':memory:')
for(const file of ['../cms/start.sql','../src/inquiry/schema.sql']){
  const sql=readFileSync(new URL(file,import.meta.url),'utf8')
  database.exec(file.includes('cms/')?sql.split(';')[0]+';':sql)
}
const sensitive='NONPUBLIC@example.invalid'
const names=[],mail=[],failures=[]
const pass=name=>names.push(name)
let home=200,mode='live',json='[{"code":"A","title":"Test","url":"/p/"}]',dbDown=false,mailStatus=200
const server=createServer(async(req,res)=>{
  try{
    let body=''
    for await(const chunk of req)body+=chunk
    const send=(status,data,type='application/json')=>{res.writeHead(status,{'Content-Type':type});res.end(data)}
    assert(!req.headers.cookie)
    if(req.url==='/emails'){
      assert.equal(req.headers.authorization,'Bearer dummy-send')
      assert(!req.headers['cf-access-client-secret'])
      const event=JSON.parse(body)
      assert.deepEqual(event.to,[config.to])
      assert(![sensitive,'dummy-','token','secret',config.origin,'receipt','?'].some(s=>body.includes(s)))
      mail.push({key:req.headers['idempotency-key'],text:event.text})
      return send(mailStatus,JSON.stringify({id:sensitive}))
    }
    if(req.url.endsWith('/query')){
      assert.equal(req.headers.authorization,'Bearer dummy-read')
      assert(!req.headers['cf-access-client-secret'])
      assert.deepEqual(JSON.parse(body),{sql:auditSQL})
      if(dbDown)return send(403,sensitive)
      database.exec('PRAGMA query_only=ON')
      let row
      try {row=database.prepare(auditSQL).get()}finally{database.exec('PRAGMA query_only=OFF')}
      assert.deepEqual(Object.keys(row),['lock','mail','line','cleanup'])
      return send(200,JSON.stringify({success:true,result:[{success:true,results:[row]}]}))
    }
    assert.equal(req.method,'GET')
    assert.equal(req.headers['cf-access-client-secret'],'dummy-access')
    assert(!req.headers.authorization)
    if(req.url==='/index.json')return send(200,json)
    if(req.url==='/contact/')return send(200,'<main id="inquiry" data-mode="'+mode+'">'+sensitive,'text/html')
    assert.equal(req.url,'/')
    if(home==='hang')return
    if(home===302)res.setHeader('Location','http://127.0.0.1:4770/unexpected')
    if(home==='large')return send(200,'x'.repeat(1048577),'text/html')
    send(home,'<html data-facts="FI">/mix/boot.js'+sensitive,'text/html')
  }catch(e){failures.push(e);res.writeHead(500);res.end()}
})
server.listen(4770,'127.0.0.1')
await once(server,'listening')
const local=(url,opt)=>{
  const {origin,pathname}=new URL(url)
  assert([config.origin,'https://api.cloudflare.com','https://api.resend.com'].includes(origin))
  assert.equal(opt.redirect,'error')
  return fetch('http://127.0.0.1:4770'+pathname,opt)
}
const run=async(prev,minutes=0,usage=good,timeout=3000)=>{
  const report=await sweep(config,local,usage,prev,now+minutes*minute,timeout)
  assert(!JSON.stringify(report).includes(sensitive))
  assert.deepEqual(failures,[])
  return report
}
try{
  const idle=await run()
  assert.equal(idle.delivery,'idle')
  assert.equal(mail.length,0)
  await assert.rejects(sweep({...config,origin:'http://example.invalid'},local,good))
  await assert.rejects(sweep({...config,origin:config.origin+'/'},local,good))
  await assert.rejects(sweep({...config,to:'two@example.invalid,other@example.invalid'},local,good))
  pass('正常靜默，拒絕非 HTTPS、路徑與多收件人')
  home=503
  const down=await run(idle.next)
  assert.equal(down.delivery,'accepted')
  assert.equal(down.states.home,2)
  assert.equal((await run(down.next,15)).delivery,'idle')
  assert.equal((await run(down.next,360)).delivery,'accepted')
  home=200
  const recovery=await run(down.next,380)
  assert.equal(recovery.events[0],'home 恢復')
  assert.equal((await run(recovery.next,395)).delivery,'idle')
  home=503
  await run(recovery.next,410)
  assert.notEqual(mail.at(-1).key,mail[0].key)
  pass('503、跨輪冷卻、六小時提醒、恢復、復發新鍵')
  home=302
  assert.equal((await run()).states.home,2)
  home='large'
  assert.equal((await run()).states.home,2)
  home='hang'
  assert.equal((await run({},0,good,350)).states.home,2)
  home=200
  pass('重新導向不跟隨、超過 1 MiB、逾時')
  mode='closed'
  const original=json
  json='[]'
  const wrong=await run()
  assert.equal(wrong.states.contact,2)
  assert.equal(wrong.states.catalogue,2)
  assert.equal(wrong.events.length,2)
  mode='live'
  json=original
  pass('HTTP 200 仍偵測收件關閉、型錄空白')
  database.exec("INSERT INTO chia_reference_write(id,token) VALUES(1,'private');"+
    "INSERT INTO chia_inquiry VALUES ('a','hidden',unixepoch()+200,unixepoch()+45,'pending','pending',1)")
  assert.equal((await run()).delivery,'idle')
  database.exec("UPDATE chia_reference_write SET acquired_at=datetime('now','-6 minutes');"+
    "UPDATE chia_inquiry SET lease=0;"+
    "INSERT INTO chia_inquiry VALUES ('b','hidden',unixepoch()+200,0,'accepted','unknown',1),"+
    "('c','hidden',1,0,'accepted','disabled',1)")
  const audit=await run()
  assert.deepEqual(Object.keys(audit.next),['serial','lock','mail','line','cleanup'])
  dbDown=true
  const lost=await run(audit.next)
  assert.equal(lost.states.database,2)
  assert(lost.next.mail&&!lost.events.some(s=>s.includes('恢復')))
  dbDown=false
  database.exec("DELETE FROM chia_reference_write;DELETE FROM chia_inquiry")
  assert.equal((await run(lost.next)).events.filter(k=>k.endsWith('恢復')).length,5)
  pass('暫時鎖與租約不誤報、殘鎖、逾期未寄、LINE 未知、過期積壓、讀取失敗不誤報恢復')
  const high=await run({},0,{...good,workerRequests:70000,kvWrites:900,errors5xx:1})
  assert.equal(high.states.workerRequests,1)
  assert.equal(high.states.kvWrites,2)
  assert.equal(high.states.errors5xx,2)
  const stale=await run(high.next,26*60)
  assert(stale.next.kvWrites&&stale.next.usage)
  assert.equal(usageStatus({...good,plan:'paid',cpuMs:27e6,logsStoredGBMonth:0},'paid',now).cpuMs,2)
  assert.equal(usageStatus({...good,images:'0'},'free',now).usage,2)
  pass('Free/Paid 臨界、5xx、過期與錯型用量')
  mailStatus=429
  const failed=await run({},0,{...good,images:4999})
  assert.equal(failed.delivery,'unconfirmed')
  mailStatus=200
  const retried=await run(failed.next,15,{...good,images:4999})
  assert.equal(retried.delivery,'accepted')
  assert.equal(mail.at(-1).key,mail.at(-2).key)
  pass('拒收保留前態、同鍵重試、機密與回應內容隔離')
  const output={at:new Date(),caseGroups:names,transport:'127.0.0.1:4770',localMailAttempts:mail.length,
    sql:'in-memory SQLite query_only',ok:true}
  writeFileSync(new URL('../evidence/5/monitor-test.json',import.meta.url),JSON.stringify(output,null,2)+'\n')
  console.log(output)
} finally {
  server.close()
  server.closeAllConnections()
  database.close()
}
