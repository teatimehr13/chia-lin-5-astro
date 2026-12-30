// Verify who can publish and whether saves carry revisions, in a disposable clone only.
import {localBrowser} from './browser.mjs'
import {startFour} from './four-lab.mjs'
import {writeFileSync,mkdirSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'

const out='evidence/4b/visual/'
mkdirSync(out,{recursive:true})
const result={start:new Date(),checks:[],network:[],errors:[],complete:false}
const {origin,api,server,project}=await startFour('visual',4616)
result.project=project.id
const check=(name,pass,facts={})=>{
  result.checks.push({name,pass,...facts})
  console.log(name,pass,facts)
  assert.ok(pass,name)
}
const trace=(tab,role)=>{
  tab.on('response',r=>{
    const req=r.request(),path=new URL(r.url()).pathname
    if (!path.includes('/content/')||path.endsWith('/lock')||req.method()==='GET')return
    const body=req.postDataJSON()||{}
    result.network.push({role,path,method:req.method(),rev:!!body._rev,fields:Object.keys(body.data||{}),status:r.status()})
  })
  tab.on('pageerror',e=>result.errors.push(e.name))
}
const snap=async(tab,name)=>tab.screenshot({path:out+name+'.png',animations:'disabled',
  mask:[tab.getByText(/^(?:Dev Admin|dev@emdash\.local)$/)]})
const pathFor=async(group,slug)=>{
  const item=(await api('/content/'+group+'?limit=50')).items.find(x=>x.slug===slug)
  assert.ok(item&&!item.draftRevisionId)
  return '/content/'+group+'/'+item.id
}
const response=(tab,path,method='PUT')=>tab.waitForResponse(r=>r.request().method()===method&&new URL(r.url()).pathname==='/_emdash/api'+path,{timeout:25000})
const enable=async tab=>{
  await tab.locator('.emdash-tb-toggle-track').click()
  await tab.locator('#emdash-toolbar[data-edit-mode=true]').waitFor()
  await tab.waitForTimeout(400)
}
const write=async(tab,selector,path,mark)=>{
  const target=tab.locator(selector)
  await target.click()
  await tab.locator('[data-emdash-editing]').waitFor({timeout:5000})
  await target.fill(mark)
  const req=response(tab,path)
  await target.press('Enter')
  return (await req).status()
}
const publish=async(tab,path)=>{
  const req=response(tab,'/visual-editing'+path+'/publish','POST')
  await tab.locator('#emdash-tb-publish').click()
  return (await req).status()
}
const read=async(path,where=origin)=>await (await fetch(where+path)).text()
let admin,editor,account
try {
  const path=await pathFor('news','article-2516')
  const privacy=await pathFor('site_pages','pages')
  const live=(await api(path)).item
  editor=await localBrowser(origin)
  const ed=editor.page
  ed.setDefaultTimeout(60000)
  trace(ed,40)
  // Match the local-only WebAuthn procedure in access.mjs. Never persist secrets.
  await ed.goto('/robots.txt')
  const cdp=await editor.context.newCDPSession(ed)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',
    hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}})
  const call=async(path,data)=>ed.evaluate(async({path,data})=>{
    const res=await fetch('/_emdash/api/'+path,{method:data?'POST':'GET',
      headers:{'X-EmDash-Request':'1','Content-Type':'application/json'},body:JSON.stringify(data)})
    if(!res.ok)throw Error(path+' HTTP '+res.status)
    return (await res.json()).data
  },{path,data})
  await api('/dev/emails')
  const email='local-visual-'+randomUUID()+'@example.invalid',name='編輯測試'
  const invite=await api('/auth/invite','POST',{role:40,email})
  const msg=(await api('/dev/emails')).items.find(x=>x.message.to===email)?.message
  // The imported origin can retain the old loopback port. Extract only the local
  // challenge from dev mail and never navigate to its origin.
  const href=invite.inviteUrl || msg?.text.match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+\/[^\s<>"]*token=[a-zA-Z0-9._-]+/)?.[0]
  assert.ok(href&&['localhost','127.0.0.1'].includes(new URL(href).hostname))
  const token=new URL(href).searchParams.get('token')
  assert.ok(token)
  const options=(await call('auth/invite/register-options',{token,name})).options
  const credential=await ed.evaluate(async o=>(await navigator.credentials.create({publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(o)})).toJSON(),options)
  account=(await call('auth/invite/complete',{token,name,credential})).user
  check('Editor session',(await call('auth/me')).role===40 && account.role===40)
  await ed.goto('/privacy-policy/?visual=edit')
  await enable(ed)
  const mark='編輯員草稿示範'
  const edStatus=await write(ed,'.nr-story-head h1',privacy,mark)
  check('Editor saves draft',edStatus===200&&(await api(privacy)).item.data.privacy_title_zh===mark,{status:edStatus})
  const blocked=await publish(ed,privacy)
  await ed.waitForTimeout(450)
  await snap(ed,'08-editor-blocked')
  check('Editor cannot publish',blocked===422 && !(await read('/privacy-policy/')).includes(mark),{status:blocked})
  const signed=await api(privacy+'/preview-url','POST',{expiresIn:'2m',pathPattern:'/privacy-policy/'})
  const preview=new URL(signed.url,origin)
  assert.ok(preview.searchParams.has('_preview'))
  const sr=await ed.request.get(origin+preview.pathname+preview.search)
  check('signed preview for editor',(await sr.text()).includes(mark)&&sr.headers()['cache-control'].includes('no-store'))
  const leaked=await read(preview.pathname+preview.search)
  check('no anonymous markup even with signed preview',!leaked.includes(mark)&&!leaked.includes('id="emdash-toolbar"'))
  await ed.goto('/robots.txt')
  await call('auth/logout',{})
  await ed.goto('/privacy-policy/?visual=edit')
  check('stale edit cookie alone grants nothing',await ed.locator('#emdash-toolbar,[data-emdash-ref]').count()===0&&!(await ed.content()).includes(mark))
  await editor.browser.close()
  admin=await localBrowser(origin)
  const {context,page}=admin
  page.setDefaultTimeout(60000)
  trace(page,50)
  await api('/auth/me','POST',{action:'dismissWelcome'})
  await page.goto('/_emdash/api/auth/dev-bypass?redirect=/news-sample-5/?visual=edit')
  await enable(page)
  const back=await context.newPage()
  back.setDefaultTimeout(30000)
  trace(back,'admin-form')
  const open=async()=>{
    const lock=response(back,path+'/lock','POST')
    await back.goto('/_emdash/admin'+path+'?locale=zh-TW')
    assert.equal((await lock).status(),200)
    await back.locator('#field-title_zh').waitFor()
    await back.waitForTimeout(550)
  }
  const form=async value=>{
    const wait=response(back,path)
    await back.locator('#field-title_zh').fill(value)
    await back.keyboard.press('Control+s')
    return (await wait).status()
  }
  await open()
  const first='第一版｜前台先存'
  check('front saved first',await write(page,'.nr-story-head h1',path,first)===200)
  const stale=await form('舊後台分頁')
  check('stale backend rejected',stale===409&&(await api(path)).item.data.title_zh===first,{status:stale})
  await back.locator('[data-cl-conflict=CONFLICT]').waitFor()
  await snap(back,'09-backend-409')
  await open()
  await page.reload()
  await page.locator('.nr-story-head h1').waitFor()
  const winning='第二版｜後台先存'
  check('backend now saved first',await form(winning)===200&&(await api(path)).item.data.title_zh===winning)
  const older='第三版｜舊前台分頁'
  const overwritten=await write(page,'.nr-story-head h1',path,older)
  const current=(await api(path)).item
  result.visualConflict={status:overwritten,overwrote:current.data.title_zh===older,retainedWinner:current.data.title_zh===winning}
  console.log('stale front',result.visualConflict)
  await snap(page,'10-stale-visual')
  await back.close()
  const adminStatus=await publish(page,path)
  const entry=(await api(path)).item
  check('Admin publication only in disposable clone',adminStatus===200&&entry.liveRevisionId!==live.liveRevisionId&&
    !entry.draftRevisionId&&(await read('/news-sample-5/')).includes(current.data.title_zh),{status:adminStatus})
  check('other article draft still pending',!!(await api('/content/news?limit=30')).items.find(i=>i.slug==='article-2729')?.draftRevisionId)
  result.complete=true
}catch(e){
  const current=admin?.page||editor?.page
  if(current)await snap(current,'guard-debug').catch(()=>{})
  console.error(e.name,e.message.split('\n')[0].split('?')[0],e.stack.match(/visual4b-guard\.mjs:\d+/g))
  process.exitCode=1
}finally{
  await editor?.browser.close()
  await admin?.browser.close()
  if(account?.id) await api('/admin/users/'+account.id+'/disable','POST',{}).catch(()=>{})
  await api('/auth/logout','POST',{}).catch(()=>{})
  await server.close()
  result.flags=server.flags()
  result.end=new Date()
  writeFileSync(out+'guards.json',JSON.stringify(result,null,2)+'\n')
}
