// Isolated cf sign-in and read-only account identification. No deploy/resource commands.
import {spawnSync} from 'node:child_process'
import {readFileSync, readdirSync, mkdirSync, realpathSync, existsSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {createHash,randomBytes} from 'node:crypto'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'

const root=resolve(import.meta.dirname,'..')
const cli=join(root,'node_modules/cf/bin/cf')
const dir=join(root,'.local/p6a-auth')
const profilePath=join(dir,'profile-name')
const target='Henry Web Studio'
const accountDigest='bf3f26137afe61f00fbe3d9ce3943df925f59098cf7b19c7cc56396eea013794'
const scopes=['user:read','account:read','billing:read','workers:read']
// Only the two project Workers and their dedicated bindings/Access apps.
// No DNS, purchases, IdP edits, email, previews or service tokens.
const projectScopes=[...scopes,'workers-scripts.read','workers-scripts.write','workers-kv-storage.read',
  'workers-kv-storage.write','d1.read','d1.write','workers-r2.read','workers-r2.write','workers-r2-bucket-item.read',
  'workers-r2-bucket-item.write','images.read','account-analytics.read','workers-observability.read',
  'access-org.read','access-idp.read','access-app.read','access-app.write','access-policy.read','access-policy.write']
const js=s=>JSON.parse(readFileSync(s,'utf8'))
const setupNative='npm.cmd install @napi-rs/keyring@1.3.0 --prefix .local/p6a-auth/config/cloudflare/native/keyring --cache .local/p6a-auth/cache --registry=https://registry.npmjs.org/ --no-audit --no-fund --ignore-scripts --no-save --no-package-lock'
const childDir=(parent,name)=>{
  const path=join(parent,name)
  mkdirSync(path,{recursive:true})
  assert(realpathSync.native(path)===path)
  return path
}
export function isolatedEnv(){
  assert(process.platform==='win32' && js(join(root,'node_modules/cf/package.json')).version==='1.4.0')
  assert.equal(realpathSync.native(dir),dir)
  const home=childDir(dir,'home'), config=childDir(dir,'config'), cache=childDir(dir,'cache'),tmp=childDir(dir,'temp')
  const native=join(config,'cloudflare/native/keyring/node_modules/@napi-rs/keyring')
  if(!existsSync(native))throw Error('NATIVE')
  assert(realpathSync.native(native)===native && js(join(native,'package.json')).version==='1.3.0')
  assert.equal(typeof createRequire(import.meta.url)(native).Entry,'function')
  return {PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,ComSpec:process.env.ComSpec,PATHEXT:process.env.PATHEXT,
    HOME:home,USERPROFILE:home,LOCALAPPDATA:home,APPDATA:home,XDG_CONFIG_HOME:config,XDG_CACHE_HOME:cache,
    TEMP:tmp,TMP:tmp,TMPDIR:tmp,CF_DELEGATION:'1',NO_UPDATE_NOTIFIER:'1',NO_COLOR:'1',
    CF_SEND_TELEMETRY:'false',CF_TELEMETRY_DISABLED:'1',WRANGLER_SEND_METRICS:'false',
    CLOUDFLARE_AUTH_USE_KEYRING:'true',npm_config_cache:cache,npm_config_userconfig:join(home,'empty.npmrc')}
}
export function profile(){
  assert(realpathSync.native(profilePath)===profilePath)
  const name=readFileSync(profilePath,'utf8').trim()
  assert(/^p6a-[0-9a-f]{16}$/.test(name))
  return name
}

function run(args,account='',login=false){
  const env=isolatedEnv()
  if(account){
    assert(/^[0-9a-f]{32}$/.test(account))
    env.CLOUDFLARE_ACCOUNT_ID=account
  }
  const cwd=childDir(dir,'empty')
  assert(readdirSync(cwd).length===0)
  const r=spawnSync(process.execPath,[cli,...args],{env,cwd,encoding:'utf8',windowsHide:true,
    timeout:login?360000:50000,maxBuffer:4*1024*1024,stdio:['ignore','pipe','pipe']})
  if(r.status!==0){
    // Never dump CLI output. OAuth consent URLs, email, codes and tokens are private.
    const diagnostic=String(r.stderr)+String(r.stdout)
    const reason=r.error?.code==='EPERM'?'SPAWN':r.error?.code==='ETIMEDOUT'?'TIMEOUT':
      /EADDRINUSE/.test(diagnostic)?'PORT':/keyring|keychain/i.test(diagnostic)?'KEYRING':
      /invalid.scope|unknown scope/i.test(diagnostic)?'SCOPE':/403|forbidden/i.test(diagnostic)?'DENIED':'CLI'
    throw Error(reason)
  }
  return r.stdout.trim()
}
function identify(payload,name,requested=scopes){
  const info=payload.result??payload
  assert(info.authenticated===true && info.profile?.name===name && info.profile.source==='--profile' && !info.profile.overridden)
  assert(info.tokenValid===true && Array.isArray(info.accounts))
  if(info.accounts.length!==1)throw Error('TARGET')
  const {name:title,id}=info.accounts[0]
  if(title!==target||!/^[a-f0-9]{32}$/.test(id))throw Error('TARGET')
  const allowed=new Set([...requested,'offline_access','offline'])
  if(!Array.isArray(info.scopes)||!info.scopes.every(s=>allowed.has(s))||
    !requested.every(s=>info.scopes.includes(s)))throw Error('SCOPE')
  return {name:title,id,accessibleAccounts:1,granted:info.scopes}
}
function plans(response){
  const values=response?.result??response
  if(!Array.isArray(values)||values.length>=50)throw Error('UNKNOWN')
  const result=[]
  for(const item of values){
    const plan=[item.rate_plan?.id,item.rate_plan?.public_name,item.rate_plan?.name,item.product?.name]
      .filter(s=>typeof s==='string'&&/^[\w .:/()_-]{1,128}$/.test(s)).join(' ')
    if(/workers|images|r2\b|zero.trust|access/i.test(plan))result.push(plan)
    else result.push([item.rate_plan?.id,item.rate_plan?.public_name,item.product?.name]
      .filter(x=>typeof x==='string'&&/^[A-Za-z][A-Za-z0-9 _-]{1,54}$/.test(x)&&!/[A-Fa-f0-9]{15,}/.test(x)).join(' ')||'unspecified')
  }
  return result
}

export function verifiedProject(){
  const p=profile()
  const account=identify(JSON.parse(run(['auth','whoami','--json','--profile',p])),p,projectScopes)
  if(createHash('sha256').update(account.id).digest('hex')!==accountDigest)throw Error('TARGET')
  return {...account,profile:p}
}
function main(){
  const [mode,...rest]=process.argv.slice(2)
  if(rest.length)throw Error('ARGS')
  if(mode==='check'){
    assert.match(run(['--version']),/1\.4\.0/)
    assert.match(run(['auth','create','--help']),/--scopes/)
    assert.match(run(['auth','whoami','--help']),/--json/)
    assert.match(run(['accounts','subscriptions','get','--help']),/--per-page/)
    const code=readFileSync(join(root,'node_modules/cf/dist/cf-3808e752.mjs'),'utf8')
    for(const scope of projectScopes)assert(code.includes(','+scope+',')||code.includes('\x60'+scope+','))
    const sample={profile:{name:'test',source:'--profile',overridden:false},authenticated:true,tokenValid:true,scopes,accounts:[{id:'0'.repeat(32),name:target}]}
    assert.throws(()=>identify({...sample,accounts:[]},'test'))
    assert.throws(()=>identify({...sample,accounts:sample.accounts.concat(sample.accounts)},'test'))
    assert.throws(()=>identify(sample,'wrong'))
    assert.throws(()=>identify({...sample,profile:{...sample.profile,overridden:true}},'test'))
    assert.throws(()=>identify({...sample,accounts:[{...sample.accounts[0],name:'Other'}]},'test'))
    assert.throws(()=>identify({...sample,scopes:[...scopes,'workers:write']},'test'))
    assert.throws(()=>identify({...sample,scopes:undefined},'test'))
    assert.throws(()=>identify(sample,'test',projectScopes))
    assert.throws(()=>identify({...sample,scopes:projectScopes},'test'))
    assert.throws(()=>identify({...sample,scopes:[...projectScopes,'dns_records:write']},'test',projectScopes))
    assert.equal(identify({...sample,scopes:projectScopes},'test',projectScopes).name,target)
    assert.equal(identify(sample,'test').name,target)
    assert.deepEqual(plans([]),[])
    assert.deepEqual(plans({result:[{rate_plan:{public_name:'Workers Free'}}]}),['Workers Free'])
    console.log('cf 1.4.0, isolated paths, local keyring module, CLI syntax and identification checks passed. No sign-in or cloud call.')
    return
  }
  if(mode==='project-login'){
    const p=profile()
    console.log('只授權 Henry Web Studio，若無法單選或要求付款請取消。')
    run(['auth','create',p,'--browser','--no-device','--scopes',...projectScopes],'',true)
    console.log('官方流程結束。僅完成授權動作，仍須核對帳戶、配額與入口。')
    return
  }
  if(mode==='project-check'){
    const {name,id,accessibleAccounts,granted}=verifiedProject()
    console.log(JSON.stringify({name,id,accessibleAccounts,granted}))
    return
  }
  if(mode==='login'||mode==='replace-grant'){
    isolatedEnv()
    if(mode==='replace-grant'){
      // The cf named-profile logout asks Cloudflare to revoke this profile's
      // refresh token. Never use the global logout or touch another profile.
      const p=profile()
      run(['auth','delete',p])
      console.log('已由 cf 送出本案舊授權的登出請求，已移除本案舊設定。')
    }
    if(!existsSync(profilePath))writeFileSync(profilePath,'p6a-'+randomBytes(8).toString('hex'),{flag:'wx'})
    console.log('只勾選 Henry Web Studio。若無法限制為單一帳戶、出現寫入權限或要求付款，請取消。不要回傳連結、代碼或畫面。')
    run(['auth','create',profile(),'--browser','--no-device','--scopes',...scopes],'',true)
    console.log('本案獨立登入已完成。請只回覆「已授權」。尚未建立任何資源。')
    return
  }
  if(mode==='scope'){
    // Read only OAuth identity metadata. Never pass an account ID or query a
    // subscription here, even if the account name matches.
    const p=profile()
    const data=JSON.parse(run(['auth','whoami','--json','--profile',p]))
    const info=data.result??data
    assert(info.profile?.name===p&&info.profile.source==='--profile'&&!info.profile.overridden)
    const list=info.accounts, single=Array.isArray(list)&&list.length===1?list[0]:null
    const known=new Set([...projectScopes,'offline_access','offline'])
    console.log(JSON.stringify({
      authenticated:info.authenticated===true,tokenValid:info.tokenValid===true,
      accountCount:Array.isArray(list)?list.length:null,
      exactTarget:single?single.name===target:null,
      caseOrSpacesOnly:single?single.name?.trim().toLowerCase()===target.toLowerCase():null,
      validId:single?/^[0-9a-f]{32}$/.test(single.id):null,
      permissions:info.scopes?.filter(s=>known.has(s))??null,
      unexpected:info.scopes?.filter(s=>!known.has(s)).length??null
    }))
    return
  }
  if(mode==='identify'||mode==='plan'){
    const p=profile()
    const account=identify(JSON.parse(run(['auth','whoami','--json','--profile',p])),p)
    if(createHash('sha256').update(account.id).digest('hex')!==accountDigest)throw Error('TARGET')
    if(mode==='plan'){
      const response=JSON.parse(run(['accounts','entitlements','get','--profile',p],account.id))
      const rows=response.result??response
      assert(Array.isArray(rows))
      const summary={}
      for(const row of rows){
        const key=row.feature?.key??row.id
        if(typeof key!=='string'||!/^[-\w.]{1,100}$/.test(key)||!/(^|[._-])(workers?|r2|images|d1)([._-]|$)/i.test(key))continue
        const v=row.allocation?.value
        summary[key]=typeof v==='boolean'||Number.isFinite(v)||['free','paid','standard','unbound','bundled','enterprise','default','pro','business'].includes(String(v).toLowerCase())?v:'unknown'
      }
      console.log(JSON.stringify({name:account.name,features:summary}))
      return
    }
    let subscriptions,count=null,details=null
    try{
      const res=JSON.parse(run(['accounts','subscriptions','get','--per-page','50','--profile',p],account.id))
      subscriptions=plans(res)
      const rows=res.result??res
      count=rows.length
      details=rows.filter(row=>row.rate_plan?.id==='r2_paid').map(row=>({
        active:row.state==='Paid'||row.state==='Active',
        state:['Paid','Active','Trial','Failed','Suspended','Cancelled','Free'].includes(row.state)?row.state:null,
        listedPrice:Number.isFinite(row.price)?row.price:null,
        currency:row.currency==='USD'?'USD':null,
        frequency:['monthly','yearly'].includes(row.frequency)?row.frequency:null
      }))
    }
    catch{ subscriptions=null }
    console.log(JSON.stringify({...account,subscriptions,count,details,note:'No explicit plan entry means unverified. Confirm Workers Free in dashboard.'}))
    return
  }
  throw Error('ARGS')
}
if(import.meta.main){
  try{main()}catch(e){
    const msg=e.message
    if(msg==='NATIVE')console.error(setupNative)
    else if(msg==='TARGET')console.error('無法證實只授權 Henry Web Studio，已停止，未查詢任何帳戶訂閱。')
    else console.error('作業已停止。',/^(SPAWN|TIMEOUT|PORT|KEYRING|SCOPE|DENIED|CLI|ARGS)$/.test(msg)?msg:'CHECK',
      e.stack?.match(/p6a-account\.mjs:\d+/)?.[0]??'')
    process.exitCode=1
  }
}
