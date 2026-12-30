// Fresh production-mode loopback previews. No restored DB/KV or user profile.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { astro, lab, root } from './runtime.mjs'
import { localBrowser } from './browser.mjs'

export const port = process.argv.includes('--init') ? 4710 : process.argv.includes('--backup') ? 4742 : 4760
export const origin = 'http://localhost:' + port
export const email = () => 'test-' + randomUUID() + '@example.invalid'
export const secret = () => randomBytes(32).toString('hex')
export const windowVars = () => ({
  CHIA_SETUP_SECRET:secret(), CHIA_SETUP_UNTIL:new Date(Date.now()+600000).toISOString()
})

export function freshProject(mode='setup') {
  assert.ok(['setup','recovery','standard'].includes(mode))
  assert.ok(!Object.keys(process.env).some(k => /^(EMAIL_SMTP_|CHIA_SITE_URL|CHIA_SETUP_|CHIA_PUBLIC_)/i.test(k)))
  const project=lab('full')
  assert.equal(project.dir, resolve(root,'.local',project.id))
  assert.ok(!existsSync(resolve(project.dir,'.local/db')))
  const cfg=resolve(project.dir,'astro.config.mjs')
  const file=readFileSync(cfg,'utf8').replaceAll('4799',String(port))
  assert.ok(file.includes(origin))
  writeFileSync(cfg,file)
  // The normal build has no bootstrap bindings at all. Declare only in this copy.
  const cf=resolve(project.dir,'cloudflare.config.ts')
  if(mode!=='standard') {
    const names=mode==='setup'?['CHIA_SETUP_SECRET','CHIA_SETUP_UNTIL']
      :['CHIA_REENABLE_USER','CHIA_REENABLE_UNTIL','CHIA_TEST_SINK']
    const cloud=readFileSync(cf,'utf8').replace('env: {',
      'env: { '+names.map(name=>name+': bindings.secret(),').join(' '))
    assert.ok(names.every(name=>cloud.includes(name)))
    writeFileSync(cf,cloud)
  }
  // A synthetic, empty collection is enough to exercise editorial permissions.
  writeFileSync(resolve(project.dir,'cms/seed.json'),JSON.stringify({
    version:'1',defaultLocale:'zh-TW',meta:{name:'Local auth test'},
    settings:{title:'Local auth test',timezone:'Asia/Taipei',staging:true},
    collections:[{slug:'site_pages',label:'Test pages',labelSingular:'Test page',
      titleField:'title_zh',supports:['drafts','revisions'],
      fields:[{slug:'title_zh',type:'string',label:'Title',required:true}]}]
  }))
  return project
}

export async function preview(project, vars = {}) {
  const path=resolve(project.dir,'.dev.vars')
  assert.equal(project.dir,resolve(root,'.local',project.id))
  assert.match(project.id,/^full-[a-f0-9]{8}-[a-f0-9]{3}$/)
  assert.ok(Object.keys(vars).every(k=>/^CHIA_(?:SETUP_SECRET|SETUP_UNTIL|REENABLE_USER|REENABLE_UNTIL|TEST_SINK)$/.test(k)))
  writeFileSync(path,Object.entries(vars).map(([k,v])=>k+'='+JSON.stringify(v)).join('\n')+'\n')
  try { return await astro(project,'preview',port) }
  finally { writeFileSync(path,'') }
}

export async function actor(label, events) {
  const { browser, context, page } = await localBrowser(origin)
  try {
    await page.goto('/robots.txt')
    assert.equal(new URL(page.url()).origin,origin)
    const cdp=await context.newCDPSession(page)
    await cdp.send('WebAuthn.enable')
    const newDevice = async () => (await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{
      protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,
      isUserVerified:true,automaticPresenceSimulation:true
    }})).authenticatorId
    let device=await newDevice()
    const swap = async () => {
      await cdp.send('WebAuthn.removeVirtualAuthenticator',{authenticatorId:device})
      device=await newDevice()
    }
    async function call(path, method='GET', data, expected=200, extra={}) {
      assert.ok(path.startsWith('/') && !path.startsWith('//') && !/[\\#]|\.\./.test(path))
      const headers={origin,'X-EmDash-Request':'1',...extra}
      const result=await context.request.fetch(origin+'/_emdash/api'+path,{method,data,headers,maxRedirects:0})
      const status=result.status()
      const body=await result.json().catch(()=>({}))
      const name=label+' '+method+' '+path.split('?')[0].replace(/\/users\/[^/]+/,'/users/:id')
        .replace(/\/passkey\/[^/]+$/,part=>['/passkey/options','/passkey/verify'].includes(part)?part:'/passkey/:id')
      const code=body.error?.code
      events.push({name,status,code})
      assert.ok([expected].flat().includes(status),name+' '+status+' '+(code||''))
      assert.ok(result.headers()['cache-control']?.includes('no-store'),name+' must not cache')
      if(status===200)assert.ok(body.success,name)
      return body.data
    }
    const create = async options => {
      assert.equal(options.rp.id,'localhost')
      return page.evaluate(async opts => (await navigator.credentials.create({
        publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(opts)
      })).toJSON(),options)
    }
    const addKey = async () => {
      const {options}=await call('/auth/passkey/register/options','POST',{})
      const credential=await create(options)
      return (await call('/auth/passkey/register/verify','POST',{credential})).passkey
    }
    const login = async (role,expected=200) => {
      const {options}=await call('/auth/passkey/options','POST',{})
      assert.equal(options.rpId,'localhost')
      const credential=await page.evaluate(async opts => (await navigator.credentials.get({
        publicKey:PublicKeyCredential.parseRequestOptionsFromJSON(opts)
      })).toJSON(),options)
      const verified=await call('/auth/passkey/verify','POST',{credential},expected)
      if(expected!==200)return
      const {user}=verified
      const me=await call('/auth/me')
      assert.ok(user.id===me.id && me.role===role)
    }
    const logout = async () => {
      await call('/auth/logout','POST',{})
      await call('/auth/me','GET',undefined,401)
    }
    const accept = async (token,role) => {
      const name='Test '+label
      const {options}=await call('/auth/invite/register-options','POST',{token,name})
      const credential=await create(options)
      const {user}=await call('/auth/invite/complete','POST',{token,name,credential})
      assert.ok(user.role===role && user.id===(await call('/auth/me')).id)
      await call('/auth/invite/register-options','POST',{token,name},[400,404,410])
      return user.id
    }
    const cookie = async () => {
      const saved=(await context.cookies(origin)).find(x=>x.name==='__Host-chia-5')
      assert.ok(saved && saved.httpOnly && saved.secure && saved.sameSite==='Lax' && saved.path==='/' && saved.domain==='localhost')
      return saved
    }
    return {call,create,swap,addKey,login,logout,accept,cookie,browser,page,context}
  } catch (error) { await browser.close(); throw error }
}
