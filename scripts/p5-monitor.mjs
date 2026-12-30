/* One sweep on a trusted, independent host. Not imported by the site.
   No ambient cloud SDK, URL from responses, cookie jar, redirects or arbitrary SQL. */
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,renameSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'

const hour=3600000
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const check=ok=>{if(!ok)throw Error('invalid')}
const validNumber=n=>Number.isFinite(n)&&n>=0
const databaseMetrics=['lock','mail','line','cleanup']
export const auditSQL=[
  "SELECT EXISTS(SELECT 1 FROM chia_reference_write WHERE unixepoch(acquired_at) IS NULL OR unixepoch(acquired_at) <= unixepoch()-300 OR unixepoch(acquired_at)>unixepoch()+60) AS lock,",
  "COUNT(*) FILTER (WHERE email!='accepted' AND (email!='pending' OR lease<=unixepoch())) AS mail,",
  "COUNT(*) FILTER (WHERE email='accepted' AND line NOT IN ('accepted','disabled') AND (line!='pending' OR lease<=unixepoch())) AS line,",
  "MAX(EXISTS(SELECT 1 FROM chia_inquiry_limit WHERE expires<unixepoch()-7200),",
  "EXISTS(SELECT 1 FROM chia_inquiry WHERE expires<unixepoch()-7200)) AS cleanup FROM chia_inquiry"
].join(' ')

export function limits(plan){
  check(['free','paid'].includes(plan))
  const paid=plan==='paid'
  return {
    ...(paid?{workerRequests:1e7,cpuMs:3e7,cpuP99Ms:200,d1Reads:25e9,d1Writes:5e7,dbMB:10000,
      kvReads:1e7,kvWrites:1e6,kvLists:1e6,kvDeletes:1e6,logsGB:50,logsStoredGBMonth:10}:
      {workerRequests:1e5,cpuP99Ms:10,d1Reads:5e6,d1Writes:1e5,dbMB:500,
        kvReads:1e5,kvWrites:1000,kvLists:1000,kvDeletes:1000,logsGB:.5}),
    d1GB:5,kvGB:1,images:5000,r2GB:10,r2A:1e6,r2B:1e7,
    mailDay:100,mailMonth:3000,lineMonth:200
  }
}

// Missing data means unknown. Never clear an existing incident because its source vanished.
export function usageStatus(input,plan,now){
  const quotas=limits(plan)
  const result={usage:0}
  const age=now-Date.parse(input?.at)
  if(input?.plan!==plan||!validNumber(age)||age>25*hour) return {usage:2}
  for(const [key,max] of Object.entries(quotas)){
    const value=input[key]
    if(!validNumber(value)){result.usage=2;continue}
    result[key]=value>=max*.9?2:value>=max*.7?1:0
  }
  for(const key of ['errors5xx','cpuFailures','cronFailures']){
    if(!Number.isSafeInteger(input[key])||input[key]<0)result.usage=2
    else result[key]=input[key]?2:0
  }
  return result
}

async function request(send,url,options,timeout){
  const signal=AbortSignal.timeout(timeout)
  const response=await send(url,{...options,signal,redirect:'error',credentials:'omit',cache:'no-store'})
  if(response.status!==200){await response.body?.cancel();throw Error('http')}
  const chunks=[]
  let length=0
  for await(const part of response.body){
    length+=part.length
    check(length<=1024*1024)
    chunks.push(part)
  }
  return {type:response.headers.get('content-type')?.split(';')[0],body:Buffer.concat(chunks).toString()}
}

function post(token,data,extra={}){
  return {method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...extra},
    body:JSON.stringify(data)}
}

export async function sweep(c,send,usage,previous={},now=Date.now(),timeout=8000){
  check(/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/.test(c.origin)&&new URL(c.origin).origin===c.origin)
  check(['closed','live'].includes(c.mode)&&/^[a-f0-9]{32}$/.test(c.account)&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(c.db))
  check(c.readToken&&c.mailToken&&[c.to,c.from].every(v=>typeof v==='string'&&/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(v)))
  check(!!c.accessId===!!c.accessSecret)
  const headers=c.accessId?{'CF-Access-Client-Id':c.accessId,'CF-Access-Client-Secret':c.accessSecret}:{}
  const states=usageStatus(usage,c.plan,now)
  const checks={
    home:['/',s=>s.includes('data-facts="FI"')&&s.includes('/mix/boot.js')],
    catalogue:['/index.json',s=>{
      const data=JSON.parse(s)
      return Array.isArray(data)&&data.length>0&&data.every(row=>row?.code&&row.title&&row.url)
    }],
    contact:['/contact/',s=>s.includes('id="inquiry"')&&s.includes('data-mode="'+c.mode+'"')]
  }
  await Promise.all(Object.entries(checks).map(async([key,[path,test]])=>{
    try {
      const {body,type}=await request(send,c.origin+path,{method:'GET',headers},timeout)
      check(type===(key==='catalogue'?'application/json':'text/html')&&test(body))
      states[key]=0
    } catch {states[key]=2}
  }))
  try {
    const url='https://api.cloudflare.com/client/v4/accounts/'+c.account+'/d1/database/'+c.db+'/query'
    const data=JSON.parse((await request(send,url,post(c.readToken,{sql:auditSQL}),timeout)).body)
    const result=data.result?.[0],row=result?.results?.[0]
    check(data.success===true&&result.success===true&&result.results.length===1&&
      databaseMetrics.every(k=>Number.isSafeInteger(row[k])&&row[k]>=0))
    states.database=0
    for(const k of databaseMetrics) states[k]=row[k]?2:0
  } catch {states.database=2}

  const active={serial:previous.serial??0},events=[]
  check(Number.isSafeInteger(active.serial)&&active.serial>=0)
  const names=[...Object.keys(checks),'database',...databaseMetrics,'usage',...Object.keys(limits(c.plan)),
    'errors5xx','cpuFailures','cronFailures']
  for(const key of names){
    const prior=previous[key]
    if(prior)check([1,2].includes(prior.level)&&validNumber(prior.sent))
    const level=states[key]
    if(level===undefined){
      if(prior)active[key]={level:prior.level,sent:prior.sent}
      continue
    }
    if(level)active[key]={level,sent:prior?.sent??0}
    if(level===0&&!prior)continue
    if(level===prior?.level&&now-prior.sent<6*hour)continue
    events.push(key+' '+['恢復','警戒 70%','異常或達 90%'][level])
  }
  let delivery='idle'
  if(events.length){
    const alert={from:c.from,to:[c.to],subject:'嘉林網站監測',text:events.join('\n')}
    const key=digest([c.origin,c.db,previous,alert])
    try {
      const answer=await request(send,'https://api.resend.com/emails',
        post(c.mailToken,alert,{'Idempotency-Key':key}),timeout)
      const id=JSON.parse(answer.body).id
      check(typeof id==='string'&&id.length>0)
      delivery='accepted'
      active.serial=now
      for(const event of events){
        const key=event.split(' ')[0]
        if(active[key])active[key].sent=now
      }
    } catch {delivery='unconfirmed'}
  }
  const next=delivery==='unconfirmed'?previous:active
  return {states,events,delivery,next}
}

function mainConfig(env,[action,origin,confirmation]){
  check(action==='watch'&&origin&&origin===env.P5_WATCH_ORIGIN&&confirmation==='--notify-approved')
  return {origin,mode:env.P5_WATCH_MODE,plan:env.P5_WATCH_PLAN,
    account:env.P5_WATCH_ACCOUNT,db:env.P5_WATCH_DB,readToken:env.P5_WATCH_D1_READ,
    to:env.P5_WATCH_TO,from:env.P5_WATCH_FROM,mailToken:env.P5_WATCH_MAIL_TOKEN,
    accessId:env.P5_WATCH_ACCESS_ID,accessSecret:env.P5_WATCH_ACCESS_SECRET}
}

if(import.meta.main){
  try {
    const c=mainConfig(process.env,process.argv.slice(2))
    const base=resolve(import.meta.dirname,'../.local/monitor')
    mkdirSync(base,{recursive:true,mode:0o700})
    const file=resolve(base,digest([c.origin,c.db,c.to,c.plan])+'.json')
    let usage,previous={}
    try {usage=JSON.parse(readFileSync(resolve(base,'usage.json')))}catch{}
    try {previous=JSON.parse(readFileSync(file)).active;check(previous&&typeof previous==='object'&&!Array.isArray(previous))}
    catch(e){if(e.code!=='ENOENT')throw e}
    const {states,delivery,next}=await sweep(c,fetch,usage,previous)
    const at=new Date().toISOString()
    writeFileSync(file+'.tmp',JSON.stringify({at,active:next}),{mode:0o600})
    renameSync(file+'.tmp',file)
    console.log(JSON.stringify({at,states,delivery}))
    process.exitCode=delivery==='unconfirmed'?2:Object.keys(next).some(k=>k!=='serial')?1:0
  }catch{
    console.error('監測未完成。請檢查執行條件、權限與狀態檔。')
    process.exitCode=2
  }
}
