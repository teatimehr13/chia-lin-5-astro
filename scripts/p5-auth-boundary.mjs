// Deterministic Worker policy checks. The HTTPS hosts are synthetic values
// for Request objects, never fetched. The HTTP probes use only this lab.
import assert from 'node:assert/strict'
import { authBoundary } from '../src/security/auth.mjs'
import { workflowGuard } from '../src/approval/workflow.mjs'
import { origin, secret, windowVars } from './p5-auth-lab.mjs'

const closed=[
  ['GET','/_emdash/admin/setup'],['GET','/_emdash/api/setup/status'],
  ['POST','/_emdash/api/setup/admin'],['GET','/_emdash/api/auth/dev-bypass'],
  ['POST','/_emdash/api/setup/dev-bypass'],['POST','/_emdash/api/setup/dev-reset'],
  ['GET','/_emdash/api/dev/emails'],['POST','/_emdash/api/auth/signup/request'],
  ['POST','/_emdash/api/auth/magic-link/send'],['POST','/_emdash/api/auth/handover'],
  ['POST','/_emdash/api/oauth/register'],['GET','/_emdash/api/auth/oauth/github'],
  ['GET','/_emdash/api/admin/allowed-domains'],['GET','/_emdash/api/admin/api-tokens'],
  ['GET','/_emdash/api/admin/oauth-clients'],['GET','/_emdash/api/settings/backups/export'],
  ['GET','/_emdash/api/settings/email'],['POST','/_emdash/api/admin/plugins/key/disable'],
  ['GET','/_emdash/api/admin/transfer/status'],['GET','/_emdash/api/snapshot'],
  ['POST','/_emdash/api/import/probe'],['GET','/_emdash/api/mcp'],
  ['GET','/.well-known/oauth-protected-resource']
]

export async function policyChecks() {
  const site='https://admin.example.invalid'
  const trace=[]
  function verify(label,method,path,want,{target=site,siteUrl=site,devLab=false,headers={},vars={}}={}) {
    const h=new Headers({origin:site,'x-emdash-request':'1','sec-fetch-site':'same-origin'})
    for(const [key,value] of Object.entries(headers))if(value===null)h.delete(key);else h.set(key,value)
    const req=new Request(target+path,{method,headers:h})
    const response=authBoundary(req,siteUrl,devLab,vars)
    const status=response?.status??'pass'
    assert.equal(status,want,label)
    if(response)assert.ok(response.headers.get('cache-control').includes('no-store'))
    trace.push({label,status})
  }
  for(const [method,path] of closed)verify(method+' '+path,method,path,403)
  const authenticate='/_emdash/api/auth/passkey/options'
  for(const [label,headers] of [
    ['no origin',{origin:null}],['no request marker',{'x-emdash-request':null}],
    ['mismatched host',{host:'admin2.example.invalid'}],['cross-site',{'sec-fetch-site':'cross-site'}],
    ['same-site',{'sec-fetch-site':'same-site'}],['untrusted origin',{origin:'https://elsewhere.example.invalid'}],
    ['null origin',{origin:'null'}],['no token clients',{authorization:'Bearer invalid'}]
  ])verify(label,'POST',authenticate,403,{headers})
  verify('same origin','POST',authenticate,'pass')
  verify('no dev shortcuts on HTTPS','GET','/_emdash/api/auth/dev-bypass',403,{devLab:true})
  verify('wrong requested hostname','GET','/_emdash/admin',403,{target:'https://admin2.example.invalid',headers:{origin:null}})
  const plain='http://admin.example.invalid'
  verify('remote HTTP rejected','GET','/_emdash/admin',403,{target:plain,siteUrl:plain,headers:{origin:null}})
  const vars=windowVars()
  const headers={'x-chia-setup':vars.CHIA_SETUP_SECRET}
  const setup='/_emdash/api/setup/admin'
  verify('setup passes in window','POST',setup,'pass',{headers,vars})
  verify('setup wrong secret','POST',setup,403,{headers:{'x-chia-setup':secret()},vars})
  verify('setup cross-origin','POST',setup,403,{headers:{...headers,origin:plain},vars})
  verify('setup secret retired','POST',setup,403,{headers})
  for (const [label,until] of [['expired',new Date(Date.now()-1000).toISOString()],
    ['more than 15 minutes left',new Date(Date.now()+1200000).toISOString()],['malformed','unknown']]) {
    verify('setup '+label,'POST',setup,403,{headers,vars:{...vars,CHIA_SETUP_UNTIL:until}})
    verify('re-enable '+label,'POST','/_emdash/api/admin/users/selected/enable',403,
      {vars:{CHIA_REENABLE_USER:'selected',CHIA_REENABLE_UNTIL:until}})
  }
  const enable={CHIA_REENABLE_USER:'selected',CHIA_REENABLE_UNTIL:vars.CHIA_SETUP_UNTIL}
  verify('re-enable wrong user','POST','/_emdash/api/admin/users/other/enable',403,{vars:enable})
  verify('re-enable still needs application auth','POST','/_emdash/api/admin/users/selected/enable','pass',{vars:enable})
  verify('recovery mail limited to selected user','POST','/_emdash/api/admin/users/other/send-recovery',403,{vars:enable})
  verify('no invitations while recovery mail is active','POST','/_emdash/api/auth/invite',403,{vars:enable})
  verify('SMTP without selected user','POST','/_emdash/api/admin/users/selected/send-recovery',403,
    {vars:{EMAIL_SMTP_HOST:'smtp.example.invalid'}})
  const url=new URL('/_emdash/api/auth/me',site)
  const request=new Request(url)
  const reserved=await workflowGuard({request,url,locals:{user:{email:'Dev@Emdash.local',role:50}}})
  assert.equal(reserved.status,403)
  trace.push({label:'restored development user blocked',status:reserved.status})
  return trace
}

export async function anonymousProbes(){
  const results=[]
  const post='/_emdash/api/auth/passkey/options'
  const tests=[...closed,['POST',post,{origin:null}],['POST',post,{'x-emdash-request':null}],
    ['POST',post,{origin:'https://elsewhere.example.invalid'}],['POST',post,{'sec-fetch-site':'cross-site'}],
    ['OPTIONS',post,{origin:'https://elsewhere.example.invalid'}]]
  for(const [method,path,extra={}] of tests){
    const headers=new Headers({origin,'x-emdash-request':'1'})
    for(const [name,value] of Object.entries(extra))if(value===null)headers.delete(name);else headers.set(name,value)
    const r=await fetch(origin+path,{method,headers,redirect:'manual'})
    // Vite may answer a preflight itself and echo the trusted loopback Origin.
    // It must never grant the third-party Origin, issue a session or redirect.
    const cors=r.headers.get('access-control-allow-origin')
    assert.ok(!cors || cors===origin && headers.get('origin')===origin,'CORS '+path)
    if(method==='OPTIONS' && !cors)assert.ok([204,403].includes(r.status))
    else assert.equal(r.status,403,method+' '+path)
    for(const header of ['set-cookie','location'])assert.ok(!r.headers.has(header),header+' '+path)
    if(r.status!==204)assert.ok(r.headers.get('cache-control').includes('no-store'))
    await r.body?.cancel()
    results.push({method,path,extra,status:r.status,cors})
  }
  const admin=await fetch(origin+'/_emdash/admin',{redirect:'manual'})
  const url=new URL(admin.headers.get('location'),origin)
  assert.equal(admin.status,302)
  assert.equal(url.origin,origin)
  assert.equal(url.pathname,'/_emdash/admin/login')
  assert.ok(admin.headers.get('cache-control').includes('no-store'))
  await admin.body?.cancel()
  const login=await fetch(url,{redirect:'manual'})
  assert.equal(login.status,200)
  assert.ok(login.headers.get('cache-control').includes('no-store'))
  assert.equal(login.headers.get('referrer-policy'),'no-referrer')
  assert.ok(login.headers.has('content-security-policy'))
  await login.body?.cancel()
  return {rejected:results,admin:admin.status,login:login.status,loginCsp:true,referrer:'no-referrer'}
}

if(import.meta.main)console.log('Policy checks:',(await policyChecks()).length)
