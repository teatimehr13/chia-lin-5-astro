// End-user API session only, via the official Access CLI. Never export the login,
// read a browser profile, or use an account API credential for HTTP requests.
import {spawn,spawnSync} from 'node:child_process'
import {resolve,join} from 'node:path'
import {readFileSync,readdirSync,mkdirSync,writeFileSync,realpathSync,existsSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createRemoteJWKSet,jwtVerify} from 'jose'
import {verifiedProject} from './p6a-account.mjs'
const root=resolve(import.meta.dirname,'..')
const base=join(root,'.local/p6a-control')
const site='chia-lin-trial-p6a'
export const origin='https://'+site+'.henry-web-studio.workers.dev'
export const out=join(root,'evidence/6a/cloud')
const dir=join(root,'.local/p6a-auth/end-user')
const bin='C:\\Program Files (x86)\\cloudflared\\cloudflared.exe'
function json(path){assert.equal(realpathSync.native(path),path);return JSON.parse(readFileSync(path,'utf8'))}
function setup(qa=false){
  assert(realpathSync.native(bin).toLowerCase()===bin.toLowerCase())
  verifiedProject()
  const summary=json(join(out,'chia-lin-trial-p6a-private-deploy-1798599210277.json'))
  assert(summary.complete&&summary.site===site&&summary.steps.some(x=>x.name==='bound resources'&&x.value.mockOnly&&x.value.closedSetup))
  const f=readdirSync(out).filter(n=>n.startsWith(site+(qa?'-private-qa-check-':'-private-check-'))&&n.endsWith('.json')).sort().at(-1)
  const check=json(join(out,f))
  assert(check.complete&&check.site===site&&check.mode===(qa?'private-qa-check':'private-check')&&check.ingress.accessChallenges>=39&&
    check.ingress.accessChallenges+check.ingress.edgeBlocks===40&&!check.ingress.stopped&&
    check.steps.some(x=>x.name==='checked build'&&x.value===(qa?'be407c4503e8b0d348690047b3a91f10b67b98fc73c94bd6f7aae38f0e2c2b3e':'c0d71294734aafc1634b3d274e4b7aa96d28fe9008207f1113a47028be8323a1')))
  const policy=json(join(base,site+'-policy.json'))
  assert(/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(policy.team)&&/^[0-9a-f]{64}$/.test(policy.audience))
  assert.equal(realpathSync.native(join(root,'.local/p6a-auth')),join(root,'.local/p6a-auth'))
  if(!existsSync(dir))mkdirSync(dir)
  assert.equal(realpathSync.native(dir),dir)
  return policy
}
async function cli(login,interactive=false){
  const args=login?['access','login','--quiet',origin]:['access','token','--app',origin]
  const cfg={cwd:dir,stdio:['ignore','pipe','pipe'],windowsHide:true,
    env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,PATHEXT:process.env.PATHEXT,ComSpec:process.env.ComSpec,
      HOME:dir,USERPROFILE:dir,HOMEDRIVE:dir.slice(0,2),HOMEPATH:dir.slice(2),APPDATA:dir,LOCALAPPDATA:dir,
      TMP:dir,TEMP:dir,XDG_CONFIG_HOME:dir,XDG_CACHE_HOME:dir},encoding:'utf8',timeout:login?185000:12000,maxBuffer:90000}
  if(interactive){
    const task=spawn(bin,args,cfg)
    let prompt='',processed=false,checked=false
    const report=setTimeout(()=>{
      if(processed)return
      const found=[...prompt.matchAll(/https:\/\/[^\s<>"\x1b]+/g)].map(m=>m[0]).filter(u=>URL.canParse(u)).map(raw=>{
        const u=new URL(raw)
        return {same:u.origin===origin,access:u.hostname.endsWith('.cloudflareaccess.com'),root:u.pathname==='/',login:u.pathname.startsWith('/cdn-cgi/access/'),query:!!u.search}
      })
      console.log('Browser request pending',{found,issued:/browser/i.test(prompt),discovery:/audience|not protected/i.test(prompt)})
    },8500)
    const message=b=>{
      if(processed)return
      prompt+=b.toString()
      if(prompt.length>32768){processed=true;task.kill();return}
      const urls=[...prompt.matchAll(/https:\/\/[^\s<>"\x1b]+(?=\s)/g)].map(m=>m[0])
      for(const raw of urls){
        if(!URL.canParse(raw)||/[\r\n\x00]/.test(raw))continue
        const u=new URL(raw)
        if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||raw.length>8000)continue
        const policy=json(join(base,site+'-policy.json'))
        if(![origin,'https://'+policy.team].includes(u.origin))continue
        const own=u.origin===origin
        const valid=own&&['/','/cdn-cgi/access/login','/cdn-cgi/access/cli','/cdn-cgi/access/authorized'].includes(u.pathname)||
          !own&&u.pathname==='/cdn-cgi/access/login/'+new URL(origin).hostname
        if(!valid||!u.search)continue
        processed=true
        // Data goes to the built-in Windows browser launcher over a private pipe.
        const ps=join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
        const result=spawnSync(ps,['-NoProfile','-NonInteractive','-Command',
          "$ErrorActionPreference='Stop'; $address=[Console]::In.ReadToEnd(); Start-Process -FilePath $address"],
          {windowsHide:true,encoding:'utf8',input:u.href,stdio:['pipe','pipe','pipe'],timeout:12000})
        checked=result.status===0
        console.log('Verified trial browser launch',checked)
        prompt=''
        return
      }
    }
    task.stderr.on('data',message);task.stdout.on('data',message)
    const status=await new Promise(done=>{task.on('error',()=>done(-1));task.on('close',done)})
    clearTimeout(report)
    assert(status===0)
    return
  }
  const run=spawnSync(bin,args,cfg)
  if(run.status!==0){
    const text=String(run.stderr)+' '+String(run.stdout)
    const diagnostic=/timeout|timed out/i.test(text)||run.error?.code==='ETIMEDOUT'?'timeout':
      /not protected|failed to find|unable to find|retrieve.*aud|failed to get.*aud/i.test(text)?'app discovery':
      /browser/i.test(text)?'interactive login':/permission|access denied/i.test(text)?'permission':'no usable session'
    console.log('No usable end-user session',diagnostic)
    throw Error('CLI')
  }
  if(!login)return run.stdout.trim()
}
export async function endUser(login=false,qa=false){
  const {team,audience}=setup(qa)
  if(login)await cli(true,login==='interactive')
  const raw=await cli(false)
  assert(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(raw))
  const issuer='https://'+team
  const keys=createRemoteJWKSet(new URL(issuer+'/cdn-cgi/access/certs'),{timeoutDuration:7500})
  const {payload}=await jwtVerify(raw,keys,{issuer,audience,algorithms:['RS256'],requiredClaims:['exp','iat','sub','email']})
  assert(payload.type==='app'&&payload.sub&&payload.email&&payload.exp-payload.iat<=3700)
  return {
    request:async(path,init={})=>{
      assert(path.startsWith('/')&&!path.startsWith('//')&&!path.includes('\\')&&new URL(path,origin).origin===origin)
      const headers=new Headers(init.headers)
      headers.set('cf-access-token',raw)
      return fetch(new URL(path,origin),{...init,headers,redirect:'manual',signal:AbortSignal.timeout(45000)})
    },
    admin:async(context,path,init={})=>{
      assert(/^\/_emdash\/api\/(?:content\/products(?:[\/?]|$)|media$|auth\/(?:me|logout)$)/.test(path))
      assert(!path.includes('..')&&!path.includes('\\')&&new URL(path,origin).origin===origin)
      assert(['GET','POST','PUT'].includes(init.method))
      return context.request.fetch(origin+path,{...init,headers:{...init.headers,'cf-access-token':raw,'X-EmDash-Request':'1',origin},
        maxRedirects:0,maxRetries:0,failOnStatusCode:false,timeout:45000})
    },
    protect:async context=>{
      await context.routeWebSocket('**/*',ws=>ws.close())
      await context.route('**/*',route=>{
        const r=route.request()
        const u=new URL(r.url())
        if(u.origin!==origin||u.pathname.startsWith('/cdn-cgi/')||!['GET','HEAD','POST','PUT'].includes(r.method()))return route.abort()
        // No following redirects with injected headers, including redirects to login.
        return route.fetch({headers:{...r.headers(),'cf-access-token':raw},maxRedirects:0,maxRetries:0,timeout:45000})
          .then(response=>route.fulfill({response})).catch(()=>route.abort())
      })
    }
  }
}
if(import.meta.main){
  const result={at:new Date(),mode:'end-user',complete:false}
  try{
    assert(process.argv.length===3&&['interactive','check'].includes(process.argv[2]))
    result.interactive=process.argv[2]==='interactive'
    const {request}=await endUser(result.interactive?'interactive':false)
    result.accessIdentityVerified=true
    const r=await request('/offline/')
    result.http=r.status
    result.noindex=r.headers.get('x-robots-tag')?.includes('noindex')
    result.expected=(await r.text()).includes('合成型錄')
    assert(r.status===200&&result.noindex&&result.expected)
    result.complete=true
  }catch(e){result.failedAt=e.stack?.match(/p6a-client\.mjs:\d+/)?.[0]??'session';process.exitCode=1}
  const name='end-user-'+Date.now()+'.json'
  writeFileSync(join(out,name),JSON.stringify(result,null,2)+'\n',{flag:'wx'})
  console.log(name,result)
}
