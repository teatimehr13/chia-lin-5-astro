// Project-scoped read-only preflight, isolated cf 1.4.0. No response bodies or login data in logs.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {realpathSync,readdirSync,writeFileSync,readFileSync,existsSync} from 'node:fs'
import {isolatedEnv,verifiedProject} from './p6a-account.mjs'
import {collectUsage} from './p6a-usage.mjs'

const root=resolve(import.meta.dirname,'..')
const cwd=join(root,'.local/p6a-auth/empty')
const sites=['studio-blog-p6b']
const api='https://api.cloudflare.com/client/v4'
const modes=['limits','cpu']
const first=(s,values)=>values.includes(s)?s:null
const number=x=>Number.isFinite(x)&&x>=0?x:null
async function inspect(mode){
  assert.equal(process.cwd(),cwd)
  assert(!process.env.CLOUDFLARE_API_TOKEN&&!process.env.CF_API_TOKEN)
  const {id,profile}=verifiedProject()
  const base='/accounts/'+id
  const endpoints=new Set(['/workers/workers/'+sites[0]])
  // cf CommandClient supplies its own credentials. Refuse other origins, redirects, and mutating requests.
  const send=globalThis.fetch.bind(globalThis)
  globalThis.fetch=async(input,init)=>{
    const req=new Request(input,init)
    const u=new URL(req.url)
    assert.equal(u.origin,'https://api.cloudflare.com')
    assert(!u.username&&!u.password&&!u.hash&&!u.search)
    assert((req.method==='GET'&&u.pathname==='/client/v4'+base+'/workers/workers/'+sites[0])||
      (req.method==='POST'&&u.pathname==='/client/v4/graphql'&&modes.includes(mode)))
    return send(req,{redirect:'error',signal:AbortSignal.timeout(14000)})
  }
  const {resolveProfile}=await import('../node_modules/cf/dist/oauth-47a688c3.mjs')
  const {createCommandClient}=await import('../node_modules/cf/dist/auth-f70eab9d.mjs')
  assert.equal(resolveProfile(profile),profile)
  const client=await createCommandClient({})
  assert.equal(client.baseUrl,api)
  const data={singleTarget:true,at:new Date().toISOString(),readOnly:true}
  async function read(name,path,select,body){
    try{
      assert(body?path==='/graphql'&&body.query.startsWith('query ')&&body.variables.account===id:endpoints.has(path))
      const r=await client.fetch(api+(body?path:base+path),body?{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{method:'GET'},{timeoutInSeconds:16,maxRetries:0})
      const value=await r.json()
      if(!r.ok||value.success===false||value.errors?.length){
        data[name]={status:r.status,codes:(value.errors??[]).map(e=>number(e.code)),
          reason:(value.errors??[]).map(e=>/time range|duration|time span|interval|retention|older|before/i.test(e.message)?'range':
            /permission|access denied|not authorized|not allowed|forbidden/i.test(e.message)?'denied':
            /unknown|invalid|cannot query|error parsing|not found in type/i.test(e.message)?'schema':'other')}
        return
      }
      data[name]=select(body?value.data:value.result,value.result_info)
    }catch(e){data[name]={failure:e.name==='AssertionError'?'invalid shape or route':'request failed'}}
  }
  if(mode==='cpu'){
    const scriptName=sites[0]
    const control=join(root,'.local/p6b-control')
    const owned=JSON.parse(readFileSync(join(control,scriptName+'-worker.json'),'utf8'))
    await read('worker','/workers/workers/'+scriptName,r=>({verified:r.name===scriptName&&r.id===owned.id}))
    assert(data.worker.verified)
    const files=readdirSync(join(root,'evidence/6b')).filter(f=>/^journey-\d+\.json$/.test(f)).sort()
    const trace=files.at(-1)
    const rows=JSON.parse(readFileSync(join(root,'evidence/6b',trace))).rows
    const iso=n=>new Date(n).toISOString().slice(0,19)+'Z'
    const start=iso(Date.parse(rows[0].start)-1000-1000*(readdirSync(join(root,'evidence/6b')).filter(f=>/^cpu-\d+\.json$/.test(f)).length%6))
    const end=iso(Date.parse(rows.at(-1).end)+2400)
    const scope={start,end,accountTag:id,scriptName}
    data.trace=trace
    const transport=async({query,variables})=>{
      assert(query.startsWith('query P6A_')&&(variables.accountTag===id||query.startsWith('query P6A_units ')))
      const r=await client.fetch(api+'/graphql',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({query,variables})},{timeoutInSeconds:16,maxRetries:0})
      assert(r.ok)
      const result=await r.json()
      if(result.errors?.length){
        const key=query.match(/^query P6A_(\w+)/)?.[1]
        data.validation??={}
        data.validation[key]=result.errors.map(e=>{
          const msg=String(e.message)
          const category=/unknown|invalid|filter|argument|cannot query/i.test(msg)?'schema':
            /permission|access denied|not authorized|not allowed|forbidden/i.test(msg)?'denied':'other'
          const field=msg.match(/\b(actionType|actionStatus|requests|scriptName|bucketName|namespaceId|databaseId|readQueries|writeQueries|rowsRead|rowsWritten|datetime_geq|datetime_lt|objectCount|uploadCount|keyCount|byteCount|payloadSize|metadataSize|cpuTimeP50|cpuTimeP99)\b/)?.[0]
          return {category,field}
        })
      }
      if(result?.data?.__type?.fields){
        data.startupFields=result.data.__type.fields.filter(f=>/^[a-zA-Z]*[Ss]tart[a-zA-Z]*P(50|90|95|99)$/.test(f.name))
          .map(f=>({name:f.name,unit:f.description?.match(/microseconds?|milliseconds?|nanoseconds?/i)?.[0]??null}))
        data.cpuFields=result.data.__type.fields.filter(f=>/^cpuTimeP(50|90|95|99)$/.test(f.name)).map(f=>({
          name:f.name,unit:f.description?.match(/microseconds?|milliseconds?|nanoseconds?/i)?.[0]??null
        }))
      }
      return result
    }
    data.usage=await collectUsage(scope,transport)
    if(data.startupFields?.length){
      const fields=data.startupFields.filter(f=>/^startupCpuTimeUsP(50|95|99)$/.test(f.name)&&f.unit==='microseconds')
      if(fields.length===3){
        const variables={accountTag:id,scriptName,start,end}
        const query='query P6A_startup($accountTag:string!, $scriptName:string!, $start:Time, $end:Time){viewer{accounts(filter:{accountTag:$accountTag}){workersInvocationsAdaptive(limit:2, filter:{scriptName:$scriptName,datetime_geq:$start,datetime_lt:$end}){quantiles{'+fields.map(f=>f.name).join(' ')+'}}}}}'
        const res=await transport({query,variables})
        const value=res?.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive?.[0]?.quantiles
        if(fields.every(f=>number(value?.[f.name])!==null))data.startupCpuUs=Object.fromEntries(fields.map(f=>[f.name,value[f.name]]))
      }
    }
    {
      data.time={}
      const query='query P6A_clockcpu($accountTag:string!, $resource:string!, $start:Time, $end:Time){viewer{accounts(filter:{accountTag:$accountTag}){workersInvocationsAdaptive(limit:200,filter:{scriptName:$resource,datetime_geq:$start,datetime_lt:$end}){dimensions{datetime} sum{requests errors} quantiles{cpuTimeP50 cpuTimeP95 cpuTimeP99 startupCpuTimeUsP99}}}}}'
      const res=await transport({query,variables:{accountTag:id,resource:scriptName,start,end}})
      const series=res?.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive
      if(Array.isArray(series)&&series.length<200)data.time.cpu=series.map(r=>({at:r.dimensions.datetime,requests:r.sum.requests,errors:r.sum.errors,cpu:r.quantiles.cpuTimeP50,high:r.quantiles.cpuTimeP99,startup:r.quantiles.startupCpuTimeUsP99})).sort((a,b)=>a.at.localeCompare(b.at))
    }
  }else{
    const end=new Date()
    const window=async(days,suffix)=>{
      const variables={account:id,start:new Date(+end-days*86400000).toISOString().slice(0,19)+'Z',end:end.toISOString().slice(0,19)+'Z'}
      const query='query Limits($account:string!,$start:Time,$end:Time){viewer{accounts(filter:{accountTag:$account}){r2OperationsAdaptiveGroups(limit:100,filter:{datetime_geq:$start,datetime_lt:$end}){sum{requests} dimensions{actionType}}}}}'
      await read('r2Operations'+suffix,'/graphql',d=>{
        const accounts=d.viewer.accounts
        assert.equal(accounts.length,1)
        const rows=accounts[0].r2OperationsAdaptiveGroups
        assert(Array.isArray(rows)&&rows.length<100&&rows.every(x=>number(x.sum.requests)!==null))
        return {days,groups:rows.length,requests:rows.length?rows.reduce((s,x)=>s+x.sum.requests,0):null}
      },{query,variables})
    }
    await window(31,'31d')
    if(!data.r2Operations31d.days)await window(1,'1d')
  }
  return data
}
if(import.meta.main){
  try{
    const [mode]=process.argv.slice(2)
    assert.equal(process.argv.length,3)
    assert(modes.includes(mode)&&realpathSync.native(cwd)===cwd&&readdirSync(cwd).length===0)
    if(process.env.P6A_INSPECT_INTERNAL==='1'){
      const data=await inspect(mode)
      console.log(JSON.stringify(data))
    }else{
      const child=spawnSync(process.execPath,[import.meta.filename,mode],{cwd,env:{...isolatedEnv(),
        CLOUDFLARE_API_RETRY:'0',P6A_INSPECT_INTERNAL:'1'},stdio:['ignore','pipe','pipe'],encoding:'utf8',windowsHide:true,timeout:180000})
      if(child.status!==0){
        console.error('Inspection stopped',child.error?.code??'child',child.stderr?.match(/p6b-inspect\.mjs:\d+/)?.[0]??'')
        process.exitCode=1
      }else{
        const report=JSON.parse(child.stdout)
        assert(report.readOnly&&report.singleTarget)
        const evidence=join(root,'evidence/6b')
        assert.equal(realpathSync.native(evidence),evidence)
        const file=mode+'-'+Date.now()+'.json'
        writeFileSync(join(evidence,file),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
        console.log(file)
        console.log(JSON.stringify({...report,time:report.time&&Object.fromEntries(Object.entries(report.time).map(([k,v])=>[k,v?.length??null]))}))
      }
    }
  }catch(e){
    console.error('Preflight failed',e.stack?.match(/p6b-inspect\.mjs:\d+/)?.[0]??'')
    process.exitCode=1
  }
}
