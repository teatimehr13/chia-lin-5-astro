// Project-scoped read-only preflight, isolated cf 1.4.0. No response bodies or login data in logs.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {realpathSync,readdirSync,writeFileSync,readFileSync,existsSync} from 'node:fs'
import {isolatedEnv,verifiedProject} from './p6a-account.mjs'
import {collectUsage} from './p6a-usage.mjs'

const root=resolve(import.meta.dirname,'..')
const cwd=join(root,'.local/p6a-auth/empty')
const sites=['chia-lin-trial-p6a','chia-lin-trial-p6adr']
const api='https://api.cloudflare.com/client/v4'
const modes=['image-count','image-window','billable','preflight','limits','metrics','setup-metrics','private-metrics']
const spans={
  today:['2026-12-30T00:00:00Z',null],
  todayDR:['2026-12-30T00:00:00Z',null],
  drObject:['2026-12-30T03:29:40Z',null],
  editor:['2026-12-30T03:32:45Z','2026-12-30T03:33:54Z'],
  editorFinal:['2026-12-30T03:32:44Z','2026-12-30T03:33:56Z'],
  minuteLogin:['2026-12-30T03:05:24Z','2026-12-30T03:05:55Z'],
  front:['2026-12-30T03:00:21Z','2026-12-30T03:00:49Z'],
  forms:['2026-12-30T03:00:50Z','2026-12-30T03:01:15Z'],
  screens:['2026-12-30T03:02:32Z','2026-12-30T03:02:55Z'],
  signin:['2026-12-30T03:05:24Z','2026-12-30T03:09:00Z'],
  qa:['2026-12-30T03:18:23Z',null]
}
modes.push(...Object.keys(spans))
const first=(s,values)=>values.includes(s)?s:null
const number=x=>Number.isFinite(x)&&x>=0?x:null
async function inspect(mode){
  assert.equal(process.cwd(),cwd)
  assert(!process.env.CLOUDFLARE_API_TOKEN&&!process.env.CF_API_TOKEN)
  const {id,profile}=verifiedProject()
  const base='/accounts/'+id
  const imagePath='/billing/usage?metrics=mediaUniqueTransformations,imageResizingRequests&since=2026-12-30T03:00:00Z&granularity=hour'
  const endpoints=new Set([imagePath,'/subscriptions','/workers/account-settings','/workers/subdomain','/access/organizations','/access/apps',
    '/access/identity_providers','/r2/metrics','/members','/r2/buckets','/d1/database','/storage/kv/namespaces',...sites.map(s=>'/workers/workers/'+s)])
  // cf CommandClient supplies its own credentials. Refuse other origins, redirects, and mutating requests.
  const send=globalThis.fetch.bind(globalThis)
  globalThis.fetch=async(input,init)=>{
    const req=new Request(input,init)
    const u=new URL(req.url)
    assert.equal(u.origin,'https://api.cloudflare.com')
    assert(!u.username&&!u.password&&!u.hash&&(!u.search||mode==='billable'&&u.pathname+u.search==='/client/v4'+base+imagePath))
    const route=u.pathname.slice(('/client/v4'+base).length)
    assert((req.method==='GET'&&u.pathname.startsWith('/client/v4'+base+'/')&&endpoints.has(route+u.search))||
      (['image-count','image-window'].includes(mode)&&req.method==='POST'&&u.pathname==='/client/v4'+base+'/analytics/sql')||
      (req.method==='POST'&&u.pathname==='/client/v4/graphql'&&modes.includes(mode)&&mode!=='preflight'))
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
  if(mode==='billable'){
    await read('images',imagePath,items=>{
      assert(Array.isArray(items)&&items.length<8)
      return items.map(row=>({hour:typeof row.ts==='string'&&/^2026-12-30T\d\d:00:00(?:\.000)?Z$/.test(row.ts)?row.ts:null,
        unique:number(row.mediaUniqueTransformations),resizes:number(row.imageResizingRequests)}))
    })
    await read('storage','/r2/metrics',r=>Object.fromEntries(['published','uploaded'].map(t=>[t,
      Object.fromEntries(['objects','payloadSize','metadataSize'].map(k=>[k,number(r?.standard?.[t]?.[k])]))])))
    await read('subscriptions','/subscriptions',rows=>({total:rows.length,unchanged:rows.length===2&&['r2_paid','teams_free'].every(plan=>rows.some(i=>i.rate_plan?.id===plan&&i.price===0))}))
  }else if(['image-count','image-window'].includes(mode)){
    const owned=JSON.parse(readFileSync(join(root,'.local/p6a-control',sites[0]+'-worker.json'),'utf8'))
    await read('worker','/workers/workers/'+sites[0],r=>({verified:r.name===sites[0]&&r.id===owned.id}))
    assert(data.worker.verified)
    const time_range=mode==='image-window'?{start:'2026-12-30T03:30:00Z',end:'2026-12-30T03:36:00Z'}:{start:'2026-12-30T03:32:44Z',end:'2026-12-30T03:33:56Z'}
    const query="SELECT isBindingRequest, COUNT(*) AS transformations FROM events.imagesTransformations WHERE scriptName = 'chia-lin-trial-p6a' GROUP BY isBindingRequest LIMIT 2"
    const r=await client.fetch(api+base+'/analytics/sql',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({query,time_range})},{timeoutInSeconds:16,maxRetries:0})
    const value=await r.json()
    const parsed=value.result??value
    const rows=Array.isArray(parsed)?parsed:parsed?.data??parsed?.rows
    data.images={time_range,status:r.status,adaptive:true,billing:false}
    if(!r.ok||value.success===false||value.errors?.length){
      data.images.failure=(value.errors??[]).map(e=>({code:number(e.code),
        category:/permission|access denied|not authorized|not allowed|forbidden/i.test(e.message)?'denied':
        /unknown|invalid|cannot query|error parsing|not found in type/i.test(e.message)?'schema':'other'}))
    }else if(Array.isArray(rows)&&rows.length<=2){
      data.images.groups=rows.map(row=>{
        const isBinding=row.isBindingRequest??row[0]
        const count=Number(row.transformations??row[1])
        assert(Number.isFinite(count)&&count>=0&&[true,false,0,1,'true','false','0','1'].includes(isBinding))
        return {binding:[true,1,'true','1'].includes(isBinding),transformations:count}
      })
    }else{
      data.images.shape=Object.keys(parsed??{}).filter(f=>/^(?:results?|columns?|meta|rows?|datasets?|data|statistics|values?)$/.test(f))
    }
  }else if(mode==='preflight'){
    await read('subscriptions','/subscriptions',(items,info)=>({count:items.length,total:info?.total_count??null,
      onlyExpected:items.length===2&&['r2_paid','teams_free'].every(plan=>items.some(i=>i.rate_plan?.id===plan&&i.price===0)),
      r2Start:items.find(i=>i.rate_plan?.id==='r2_paid')?.current_period_start?.match(/^\d{4}-\d{2}-\d{2}/)?.[0]??null}))
    await read('workers','/workers/account-settings',r=>({model:first(r.default_usage_model,['bundled','free','paid','standard','unbound'])}))
    await read('workersDev','/workers/subdomain',r=>({configured:!!r?.subdomain,subdomain:/^[a-z0-9][a-z0-9-]{0,62}$/.test(r?.subdomain)?r.subdomain:null}))
    await read('organization','/access/organizations',r=>({configured:!!r?.auth_domain,providerCount:r?.allowed_idps?.length??null}))
    await read('providers','/access/identity_providers',rows=>({count:rows.length,cloudflare:rows.filter(i=>i.type==='cloudflare').length,
      supportedTypes:rows.map(i=>first(i.type,['cloudflare','cloudflare-access','onetimepin','google','github','oidc','saml','azureAD'])),
      membersOnly:rows.length===1&&rows[0].type==='cloudflare'&&rows[0].config?.restrict_to_account_members===true,
      cfFields:rows.filter(i=>i.type==='cloudflare').map(i=>Object.keys(i.config??{}).filter(k=>/^[a-z_]{1,45}$/.test(k)))}))
    await read('access','/access/apps',(rows,info)=>({count:rows.length,total:info?.total_count??null,empty:rows.length===0&&(!info||!info.total_count)}))
    await read('memberCount','/members',(rows,info)=>({count:rows.length,total:number(info?.total_count),allActive:rows.every(r=>r.status==='accepted')}))
    await read('r2Count','/r2/buckets',(value,info)=>({count:value.buckets?.length,more:!!info?.cursor}))
    await read('d1Count','/d1/database',(rows,info)=>({count:rows.length,total:number(info?.total_count)}))
    await read('kvCount','/storage/kv/namespaces',(rows,info)=>({count:rows.length,total:number(info?.total_count)}))
    for(const site of sites)await read(site,'/workers/workers/'+site,r=>({exists:!!r?.id}))
    await read('r2','/r2/metrics',r=>Object.fromEntries(['standard','infrequentAccess'].map(c=>[c,
      Object.fromEntries(['published','uploaded'].map(t=>[t,Object.fromEntries(['objects','payloadSize','metadataSize'].map(k=>[k,number(r?.[c]?.[t]?.[k])]))]))])))
  }else if(mode==='metrics'||mode==='setup-metrics'||mode==='private-metrics'||Object.hasOwn(spans,mode)){
    const scriptName=sites[0]
    const owned=JSON.parse(readFileSync(join(root,'.local/p6a-control',scriptName+'-worker.json'),'utf8'))
    await read('worker','/workers/workers/'+scriptName,r=>({verified:r.name===scriptName&&r.id===owned.id}))
    assert(data.worker.verified)
    const now=Date.now()
    const phase=mode==='private-metrics'||Object.hasOwn(spans,mode)?'private':'bootstrap'
    const min=Date.parse(phase==='private'?'2026-12-30T02:55:20Z':mode==='setup-metrics'?'2026-12-30T02:46:20Z':'2026-12-30T02:01:30Z')
    const start=spans[mode]?.[0]??new Date(Math.max(min,now-3600000)).toISOString().slice(0,19)+'Z'
    const end=spans[mode]?.[1]??new Date(mode==='setup-metrics'?Math.min(now,Date.parse('2026-12-30T02:49:33Z')):now).toISOString().slice(0,19)+'Z'
    const scope={start,end,accountTag:id,scriptName}
    const control=join(root,'.local/p6a-control')
    const config=key=>join(control,scriptName+'-'+key+'.json')
    const readConfig=key=>{
      const file=config(key)
      assert(realpathSync.native(file)===file)
      return JSON.parse(readFileSync(file,'utf8'))
    }
    if(existsSync(config('db'))&&existsSync(config('bucket'))&&existsSync(config(phase))){
      const d=readConfig('db'),bucket=readConfig('bucket'),kv=readConfig(phase)
      assert(d.name===scriptName+'-db'&&bucket.name===scriptName+'-media'&&kv.title===scriptName+'-session-'+phase)
      scope.databaseId=d.id
      scope.bucketName=bucket.name
      scope.namespaceId=kv.id
      data.sessionPhase=phase
    }
    if(['drObject','todayDR'].includes(mode)){
      const path=join(control,sites[1]+'-bucket.json')
      assert(realpathSync.native(path)===path)
      const bucket=JSON.parse(readFileSync(path,'utf8'))
      assert(bucket.name===sites[1]+'-media')
      scope.bucketName=bucket.name
      if(mode==='todayDR'){
        const dbPath=join(control,sites[1]+'-db.json')
        assert(realpathSync.native(dbPath)===dbPath)
        const db=JSON.parse(readFileSync(dbPath,'utf8'))
        assert(db.name===sites[1]+'-db'&&db.id!==scope.databaseId)
        scope.databaseId=db.id
      }else delete scope.databaseId
      delete scope.namespaceId
      delete scope.scriptName
      delete data.sessionPhase
    }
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
    if((Object.hasOwn(spans,mode)&&!['today','todayDR','drObject'].includes(mode))||mode==='setup-metrics'){
      const slices={}
      data.time=slices
      for(const [node,field,key,sum,extra] of [
        ['workersInvocationsAdaptive','scriptName','cpu','requests errors','quantiles { cpuTimeP50 cpuTimeP95 cpuTimeP99 }'],
        ['d1AnalyticsAdaptiveGroups','databaseId','d1','readQueries writeQueries rowsRead rowsWritten',''],
        ['kvOperationsAdaptiveGroups','namespaceId','kv','requests',''],
        ['r2OperationsAdaptiveGroups','bucketName','r2','requests','']]){
        if((key==='kv'||key==='r2')&&!['qa','editor','editorFinal','signin','setup-metrics'].includes(mode))continue
        const variables={accountTag:id,resource:scope[field],start,end}
        assert(variables.resource)
        const query='query P6A_clock'+key+'($accountTag:string!, $resource:string!, $start:Time, $end:Time){viewer{accounts(filter:{accountTag:$accountTag}){'+node+
          '(limit:240, filter:{'+field+':$resource,datetime_geq:$start,datetime_lt:$end}) {dimensions{datetime '+(key==='kv'||key==='r2'?'actionType':'')+'} sum{'+sum+'} '+extra+'}}}}'
        try{
          const result=await transport({query,variables})
          const rows=result?.data?.viewer?.accounts?.[0]?.[node]
          assert(rows&&rows.length<240)
          slices[key]=rows.map(r=>{
            const time=r.dimensions.datetime
            assert(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(time))
            const cells={at:time}
            for(const k of sum.split(' ')){assert(number(r.sum[k])!==null);cells[k]=r.sum[k]}
            if(extra)for(const k of ['cpuTimeP50','cpuTimeP95','cpuTimeP99']){
              assert(number(r.quantiles[k])!==null);cells[k]=r.quantiles[k]
            }
            if(r.dimensions.actionType){assert(/^[A-Za-z_]{2,40}$/.test(r.dimensions.actionType));cells.kind=r.dimensions.actionType}
            return cells
          }).sort((a,b)=>a.at.localeCompare(b.at))
        }catch{slices[key]=null}
      }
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
        console.error('Inspection stopped',child.error?.code??'child',child.stderr?.match(/p6a-inspect\.mjs:\d+/)?.[0]??'')
        process.exitCode=1
      }else{
        const report=JSON.parse(child.stdout)
        assert(report.readOnly&&report.singleTarget)
        const evidence=join(root,'evidence/6a/cloud')
        assert.equal(realpathSync.native(evidence),evidence)
        const file=mode+'-'+Date.now()+'.json'
        writeFileSync(join(evidence,file),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
        console.log(file)
        console.log(JSON.stringify({...report,time:report.time&&Object.fromEntries(Object.entries(report.time).map(([k,v])=>[k,v?.length??null]))}))
      }
    }
  }catch(e){
    console.error('Preflight failed',e.stack?.match(/p6a-inspect\.mjs:\d+/)?.[0]??'')
    process.exitCode=1
  }
}
