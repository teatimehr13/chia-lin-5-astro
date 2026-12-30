// Local production-mode EmDash authentication rehearsal. Never log secrets,
// invitation or recovery links, credential IDs, email addresses or cookies.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { astro, digest } from './runtime.mjs'
import { recoveryTest } from './p5-auth-recovery.mjs'
import { anonymousProbes, policyChecks } from './p5-auth-boundary.mjs'
import { createRequire } from 'node:module'
import { actor, email, freshProject, origin, port, preview, secret, windowVars } from './p5-auth-lab.mjs'
assert.equal(port,4760)

const project=freshProject()
const require=createRequire(import.meta.url)
const report={copy:project.id,start:new Date(),port,node:process.version,complete:false,events:[],checks:[],servers:[]}
mkdirSync('evidence/5',{recursive:true})
const file='evidence/5/auth-'+project.id+'.json'
const save=()=>writeFileSync(file,JSON.stringify(report,null,2)+'\n')
const note=title=>{report.checks.push(title);save();console.log(title)}
let server
const stop=async()=>{
  if(!server)return
  await server.close()
  report.servers.push(server.flags())
  server=undefined
}
const actors=[]
const open=async name=>{
  const client=await actor(name,report.events)
  actors.push(client)
  return client
}

try {
  report.astro=require('astro/package.json').version
  report.policy=await policyChecks()
  report.build=await astro(project,'build')
  const vars=windowVars()
  const headers={'X-Chia-Setup':vars.CHIA_SETUP_SECRET}
  server=await preview(project,vars)
  const admin=await open('primary')
  report.chrome=admin.browser.version()
  const mode=await admin.call('/auth/mode')
  assert.ok(mode.authMode==='passkey' && !mode.signupEnabled && !mode.providers.length)
  await admin.call('/setup/status','GET',undefined,403)
  await admin.call('/setup/admin','POST',{email:email()},403,{'X-Chia-Setup':secret()})
  assert.equal((await admin.call('/setup/status','GET',undefined,200,headers)).needsSetup,true)
  const setup=await admin.call('/setup','POST',{title:'Local test',includeContent:false},200,headers)
  assert.ok(setup.seedComplete)
  const userData={email:email(),name:'First admin'}
  const {options}=await admin.call('/setup/admin','POST',userData,200,headers)
  const credential=await admin.create(options)
  const other=await open('secondary')
  await other.call('/setup/admin/verify','POST',{credential},400,headers)
  const {user}=await admin.call('/setup/admin/verify','POST',{credential},200,headers)
  assert.ok(user.role===50 && user.email===userData.email)
  const primaryId=user.id
  assert.equal((await admin.call('/auth/me')).role,50)
  await admin.cookie()
  const status=await admin.call('/setup/status','GET',undefined,[200,404],headers)
  if(status)assert.equal(status.needsSetup,false)
  await admin.call('/setup/admin','POST',{email:email()},[400,404],headers)
  note('Fresh DB, protected native setup, nonce binding, first admin, secure host cookie, duplicate setup rejected')
  await admin.logout()
  await stop()
  server=await preview(project)
  report.anonymous=await anonymousProbes()
  for(const [path,method] of [['/setup/status','GET'],['/setup','POST'],['/setup/admin','POST'],['/setup/admin/verify','POST']]){
    await admin.call(path,method,method==='POST'?{}:undefined,403,headers)
  }
  await admin.login(50)
  assert.equal((await admin.call('/auth/me')).id===primaryId,true)
  note('Retired setup secret, reboot and passkey login')
  const primaryPath='/admin/users/'+primaryId
  await admin.call(primaryPath+'/disable','POST',{},400)
  await admin.call(primaryPath,'PUT',{role:10},400)
  await admin.call(primaryPath,'PUT',{email:email()},403)
  const firstKey=(await admin.call('/auth/passkey')).items[0]
  await admin.call('/auth/passkey/'+firstKey.id,'DELETE',undefined,400)
  await admin.swap()
  await admin.addKey()
  const keys=(await admin.call('/auth/passkey')).items
  assert.equal(keys.length,2)
  const oldCookie=await admin.cookie()
  await admin.logout()
  await admin.login(50)
  assert.ok(oldCookie.value!==(await admin.cookie()).value)
  note('Self-disable, own role change, recovery mailbox change and removing last key rejected. Second device enrolled and re-login rotated session')

  const invite=async(role,client)=>{
    const invite=await admin.call('/auth/invite','POST',{email:email(),role})
    const url=new URL(invite.inviteUrl)
    assert.ok(url.origin===origin && url.pathname==='/_emdash/admin/invite/accept')
    return client.accept(url.searchParams.get('token'),role)
  }
  const secondaryId=await invite(50,other)
  const editor=await open('editor')
  const editorId=await invite(40,editor)
  const editorPath='/admin/users/'+editorId
  assert.equal(new Set([secondaryId,primaryId,editorId]).size,3)
  await editor.call('/auth/invite','POST',{email:email(),role:50},403)
  await editor.call('/admin/users','GET',undefined,403)
  await editor.call(primaryPath+'/disable','POST',{},403)
  await editor.call(primaryPath+'/send-recovery','POST',{},403)
  await editor.call('/auth/passkey/'+firstKey.id,'DELETE',undefined,404)
  await other.call(primaryPath+'/send-recovery','POST',{},503)
  note('Two administrators and one editor via single-use manual invites. Account management restricted. Recovery without provider refused')
  const collection='/content/site_pages'
  const slug='local-test'
  await editor.call(collection,'POST',{slug,data:{title_zh:'Local draft'}},[200,201])
  const entry=collection+'/'+slug
  const draft=await admin.call(entry)
  const change={_rev:draft._rev,data:{title_zh:'Should not change'}}
  await editor.call(entry+'/publish','POST',{_rev:draft._rev},[403,422])
  await other.call(editorPath,'PUT',{role:10})
  assert.equal((await editor.call('/auth/me')).role,10)
  await editor.call(entry,'PUT',change,403)
  await other.call(editorPath+'/disable','POST',{})
  await editor.call('/auth/me','GET',undefined,[401,403])
  await editor.call(entry,'PUT',change,[401,403])
  await editor.login(10,401)
  const after=await admin.call(entry)
  assert.ok(after._rev===draft._rev && after.item.data.title_zh==='Local draft')
  note('Editor draft allowed, publish denied, active role downgraded, disable blocks session and login, draft unchanged')
  const beforeDisable=await admin.cookie()
  await other.call(primaryPath+'/disable','POST',{})
  await admin.call('/auth/me','GET',undefined,[401,403])
  await admin.login(50,401)
  await other.call(primaryPath+'/enable','POST',{},403)
  await other.call(primaryPath+'/send-recovery','POST',{},403)
  note('Other admin disabled the lost account. No routine re-enable or recovery to a disabled user')
  assert.equal(digest(project.dir),report.build)
  await stop()
  await recoveryTest({project,ids:[primaryId,secondaryId,editorId],admin,other,open,beforeDisable,report,note})
  report.complete=true
} finally {
  for(const client of actors)await client.browser.close()
  await stop()
  report.end=new Date()
  save()
  console.log(file)
}
