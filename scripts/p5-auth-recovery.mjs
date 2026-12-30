// Never copy production data here. The source must be the stopped test DB
// containing this run's three named synthetic users. KV is never copied.
import { DatabaseSync, backup } from 'node:sqlite'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { resolve, basename } from 'node:path'
import { existsSync, readFileSync, readdirSync, realpathSync, mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { astro, root } from './runtime.mjs'
import { freshProject, preview, secret } from './p5-auth-lab.mjs'

function folder(project) {
  assert.match(project.id,/^full-[a-f0-9]{8}-[a-f0-9]{3}$/)
  assert.equal(realpathSync.native(project.dir),resolve(root,'.local',project.id))
  return resolve(project.dir,'.local/db',project.id,'v3/d1/miniflare-D1DatabaseObject')
}

async function openDB(project,ids,readOnly=true) {
  // The local preview process exits just before workerd closes SQLite WAL
  // mappings on Windows. Open only after the emulator has had time to stop.
  await wait(2800)
  const dir=folder(project)
  assert.equal(realpathSync.native(dir),dir)
  for (const name of readdirSync(dir).filter(x=>/^[0-9a-f]{64}\.sqlite$/.test(x))) {
    const file=resolve(dir,name)
    assert.equal(realpathSync.native(file),file)
    for(let i=0;i<4;i++){
      const db=new DatabaseSync(file,{readOnly})
      try {
        const match=db.prepare("SELECT COUNT(*) AS n FROM users WHERE id IN (?,?,?) AND email LIKE 'test-%@example.invalid'").get(...ids)
        if(match.n===3 && db.prepare('SELECT COUNT(*) AS n FROM users').get().n===3) return {db,file}
        db.close()
        break
      } catch(error) {
        db.close()
        if(error.errcode!==1546||i===3)throw error
        await wait(1200)
      }
    }
  }
  throw Error('Synthetic authentication database expected')
}

async function copyToEmptyKV(project,ids,mode) {
  const dest=freshProject(mode)
  const dir=folder(dest)
  assert.ok(!existsSync(dir))
  mkdirSync(dir,{recursive:true})
  const {db,file}=await openDB(project,ids)
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM auth_tokens').get().n,0)
    await backup(db,resolve(dir,basename(file)))
  } finally {db.close()}
  return dest
}

// This provider exists only in the disposable recovery build. Captures one
// token at a time in memory on localhost. No addresses, body or URLs persisted.
async function localSink(project) {
  const key=secret()
  const plugin=String.raw`import { definePlugin } from 'emdash'
import { env } from 'cloudflare:workers'
export function createPlugin() {
  return definePlugin({
    id:'test-recovery',version:'0.1.0',capabilities:['hooks.email-transport:register'],
    hooks:{ 'email:deliver': { exclusive:true, handler:async ({message,source})=>{
      if (source!=='system' || !message.to.endsWith('@example.invalid') || !env.CHIA_TEST_SINK) throw Error('Synthetic recovery only')
      const url=new URL(message.text.match(/http:\/\/localhost:4760\/[^\s<>"]*token=[A-Za-z0-9._-]+/)?.[0])
      if(url.origin!=='http://localhost:4760' || url.pathname!=='/_emdash/api/auth/magic-link/verify')throw Error('Unexpected link')
      const sent=await fetch('http://127.0.0.1:4764/',{method:'POST',redirect:'error',
        headers:{'X-Lab-Sink':env.CHIA_TEST_SINK},body:url.searchParams.get('token')})
      if(!sent.ok)throw Error('Local test capture failed')
    }}}
  })
}
`
  writeFileSync(resolve(project.dir,'src/test-recovery.mjs'),plugin,{flag:'wx'})
  const file=resolve(project.dir,'astro.config.mjs')
  const cfg=readFileSync(file,'utf8').replace('[approval(), productEditor()]',
    "[approval(), productEditor(), {id:'test-recovery',version:'0.1.0',format:'native',entrypoint:'/src/test-recovery.mjs'}]")
  assert.ok(cfg.includes('test-recovery.mjs'))
  writeFileSync(file,cfg)
  let token
  const server=createServer(async (req,res)=>{
    if(req.method!=='POST'||req.url!=='/'||req.headers['x-lab-sink']!==key||token){
      res.writeHead(403).end()
      return
    }
    let payload=''
    for await(const data of req)payload+=data
    if(!/^[A-Za-z0-9._-]{20,256}$/.test(payload))return res.writeHead(400).end()
    token=payload
    res.writeHead(204).end()
  })
  server.listen(4764,'127.0.0.1')
  await once(server,'listening')
  return {key,take(){assert.ok(token,'No test message captured');const value=token;token=undefined;return value},
    async close(){if(server.listening)await new Promise(done=>server.close(done))}}
}

export async function recoveryTest({project,ids,admin,other,open,beforeDisable,report,note}) {
  const [primaryId,,editorId]=ids
  const path='/admin/users/'+primaryId
  const recovery=await copyToEmptyKV(project,ids,'recovery')
  report.recovery={copy:recovery.id}
  const test=await localSink(recovery)
  let server
  const stop=async()=>{
    if(server){await server.close();report.servers.push(server.flags());server=undefined}
  }
  try {
    report.recovery.build=await astro(recovery,'build')
    const vars={CHIA_REENABLE_USER:primaryId,CHIA_REENABLE_UNTIL:new Date(Date.now()+600000).toISOString(),CHIA_TEST_SINK:test.key}
    server=await preview(recovery,vars)
    await other.call('/auth/me','GET',undefined,401)
    await other.login(50)
    await other.call('/admin/users/'+editorId+'/enable','POST',{},403)
    await other.call('/admin/users/'+editorId+'/send-recovery','POST',{},403)
    await other.call('/auth/invite','POST',{},403)
    await other.call('/content/site_pages','POST',{},403)
    await other.call(path+'/enable','POST',{})
    await admin.context.addCookies([beforeDisable])
    await admin.call('/auth/me','GET',undefined,401)
    note('D1 only into new SESSION. Active admin and retired user cookies refused. Controlled re-enable applies to one ID')
    await other.call(path+'/send-recovery','POST',{})
    const expired=test.take()
    await stop()
    const {db}=await openDB(recovery,ids,false)
    try {
      const token=db.prepare("SELECT expires_at,created_at FROM auth_tokens WHERE type='recovery' AND user_id=?").get(primaryId)
      const ttl=Date.parse(token.expires_at)-Date.parse(token.created_at)
      assert.ok(Math.abs(ttl-900000)<2000)
      report.recovery.issuedMs=ttl
      assert.equal(db.prepare("UPDATE auth_tokens SET expires_at=? WHERE type='recovery' AND user_id=?")
        .run(new Date(Date.now()-60000).toISOString(),primaryId).changes,1)
    } finally {db.close()}
    server=await preview(recovery,vars)
    const replacement=await open('replacement')
    await replacement.call('/auth/magic-link/verify','POST',{token:expired},410)
    await replacement.call('/auth/me','GET',undefined,401)
    await other.call(path+'/send-recovery','POST',{})
    const token=test.take()
    await replacement.call('/auth/magic-link/verify','POST',{token})
    const restored=await replacement.call('/auth/me')
    assert.ok(restored.id===primaryId && restored.role===50)
    await admin.call('/auth/magic-link/verify','POST',{token},400)
    note('In-memory mock delivery, issued 15-minute TTL, offline expiry test, new one-time link accepted, replay refused')
    const previous=(await replacement.call('/auth/passkey')).items
    assert.equal(previous.length,2)
    const next=await replacement.addKey()
    for (const key of previous)await replacement.call('/auth/passkey/'+key.id,'DELETE')
    const kept=(await replacement.call('/auth/passkey')).items
    assert.ok(kept.length===1 && kept[0].id===next.id)
    await admin.login(50,401)
    await admin.call('/auth/me','GET',undefined,401)
    await replacement.logout()
    await replacement.login(50)
    note('Enrolled replacement before removing both lost credentials. Old device refused, new device accepted')
    await stop()
    await test.close()
    const normal=await copyToEmptyKV(recovery,ids,'standard')
    report.standard={copy:normal.id,build:await astro(normal,'build')}
    server=await preview(normal)
    await replacement.call('/auth/me','GET',undefined,401)
    const page=replacement.page
    await page.goto('/_emdash/admin/login')
    const button=page.getByRole('button',{name:/使用通行密鑰登入|sign in with passkey/i}).first()
    await button.waitFor({state:'visible',timeout:45000})
    const [signed]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/_emdash/api/auth/passkey/verify'),{timeout:45000}),
      button.click()
    ])
    assert.equal(signed.status(),200)
    await page.waitForURL(url=>url.origin==='http://localhost:4760' && /^\/_emdash\/admin\/?$/.test(url.pathname),{timeout:45000})
    report.recovery.nativeLoginUI=true
    await other.login(50)
    await other.call(path+'/enable','POST',{},403)
    await other.call(path+'/send-recovery','POST',{},503)
    await other.call('/setup/status','GET',undefined,403)
    await admin.login(50,401)
    const current=await replacement.call('/auth/me')
    assert.ok(current.id===primaryId && current.role===50)
    await replacement.logout()
    await other.logout()
    note('Normal build with no setup or recovery bindings, no mock, fresh sessions. Both administrators signed back in')
  } finally {
    await stop()
    await test.close()
  }
}
