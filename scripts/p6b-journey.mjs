// Native EmDash 1.8 blog, disposable empty test site only. The caller must
// protect an isolated Chromium context before calling run, and close it after.
import assert from 'node:assert/strict'
import {setTimeout as pause} from 'node:timers/promises'
import sharp from 'sharp'

export const slugs = Object.freeze(['p6b-trial-1', 'p6b-trial-2', 'p6b-trial-3'])
const sessions = new WeakMap()
const admin = {email:'trial-editor@example.invalid', name:'Synthetic editor'}

async function openPage(context, origin) {
  const page = await context.newPage()
  const url = origin + '/p6b-local-ceremony'
  await page.route(url, route => route.fulfill({
    contentType:'text/html', body:'<!doctype html><link rel="icon" href="data:,"><title>Test</title>'
  }), {times:1})
  await page.goto(url)
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {options:{
    protocol:'ctap2', transport:'internal', hasResidentKey:true,
    hasUserVerification:true, isUserVerified:true, automaticPresenceSimulation:true
  }})
  return page
}

async function picture(index) {
  const background = ['#226671','#a95435','#6d5498'][index]
  const bytes = await sharp({create:{width:480,height:320,channels:3,background}})
    .composite([{input:{create:{width:120,height:120,channels:3,background:'#fff2bc'}},
      left:60 + index * 120, top:100}])
    .jpeg({quality:82}).toBuffer()
  return {jpeg:bytes.toString('base64'), name:slugs[index]+'.jpg'}
}

// Reinvoke with the same live context after a diagnosed failure. Passing the
// same optional state={} also works across module reloads. Keep it in memory
// only. Check for partial commits before retrying ambiguous write failures.
export async function run({context, origin, record, page, waitMs=2200, state}) {
  const site = new URL(origin)
  assert(site.protocol === 'https:' && site.origin === origin)
  assert(typeof record === 'function' && Number.isFinite(waitMs) && waitMs >= 2100)
  state ??= sessions.get(context) ?? {}
  sessions.set(context, state)
  state.page ??= page ?? await openPage(context, origin)
  page ??= state.page
  assert(page === state.page && page.context() === context)
  assert(await page.evaluate(o => isSecureContext && location.origin === o, origin))
  const done = state.done ??= new Map()

  async function api(label, route, method='POST', body={}, remember=true) {
    if (done.has(label)) return done.get(label)
    const path = '/_emdash/api' + route
    const anonymous = path.replace(/(\/content\/posts\/)[^/]+/, '$1:id')
    await pause(waitMs)
    const start = new Date().toISOString()
    let status = 0
    try {
      const result = await page.evaluate(async ({path,method,body,origin}) => {
        if (location.origin !== origin) throw Error('Unexpected origin')
        const headers = {'X-EmDash-Request':'1'}
        let payload
        if (body.jpeg) {
          const bytes = Uint8Array.from(atob(body.jpeg), c => c.charCodeAt(0))
          payload = new FormData()
          payload.set('file', new Blob([bytes], {type:'image/jpeg'}), body.name)
          payload.set('deduplicate','false')
        } else if (method !== 'GET') {
          headers['Content-Type'] = 'application/json'
          payload = JSON.stringify(body)
        }
        const r = await fetch(path, {method,headers,body:payload,mode:'same-origin',
          credentials:'same-origin',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(115000)})
        return {status:r.status, json:await r.json().catch(() => null)}
      }, {path,method,body,origin}).catch(() => {throw Error(label+' transport failed')})
      status = result.status
      if (![200,201].includes(status) || !result.json?.success) {
        const code = result.json?.error?.code
        throw Error(label+' HTTP '+status+(/^[A-Z_]{1,48}$/.test(code) ? ' '+code : ''))
      }
      const data = result.json.data
      if (remember) done.set(label, data)
      return data
    } finally {
      await record({label,path:anonymous,method,start,end:new Date().toISOString(),status})
    }
  }

  async function ceremony(label, register=false) {
    const base = register ? '/setup/admin' : '/auth/passkey'
    const verify = label+'.verify'
    if (done.has(verify)) return done.get(verify).user
    // Challenges are single use. Request a fresh one if verification failed.
    const {options} = await api(label+'.options', register ? base : base+'/options',
      'POST', register ? admin : {}, false)
    assert((register ? options.rp.id : options.rpId) === site.hostname)
    const credential = await page.evaluate(async ({register,options}) => {
      const key = register
        ? await navigator.credentials.create({publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(options)})
        : await navigator.credentials.get({publicKey:PublicKeyCredential.parseRequestOptionsFromJSON(options)})
      return key.toJSON()
    }, {register,options})
    return (await api(verify,base+'/verify','POST',{credential})).user
  }

  const initial = await api('setup.status','/setup/status','GET')
  assert(initial.needsSetup && initial.authMode === 'passkey', 'Expected a fresh passkey site')
  for (let n=1; n<=5; n++) {
    const seed = await api('setup.seed.'+n,'/setup','POST',{title:'Trial blog',includeContent:false})
    if (seed.seedComplete) break
    assert(n < 5 && seed.seedComplete === false, 'Seed incomplete')
  }
  const owner = await ceremony('register',true)
  assert(owner.id && owner.role === 50 && owner.email === admin.email)
  for (let n=1; n<=3; n++) {
    await api('logout.'+n,'/auth/logout')
    const user = await ceremony('login.'+n)
    assert(user.id === owner.id && user.role === 50)
  }

  for (const [index,slug] of slugs.entries()) {
    const n = index+1
    const draft = await api('create.'+n,'/content/posts','POST',{slug,data:{title:'Trial draft '+n}})
    assert(draft.item.slug === slug && draft.item.status === 'draft' && draft.item.id && draft._rev)
    const route = '/content/posts/'+encodeURIComponent(draft.item.id)
    const {item} = await api('upload.'+n,'/media','POST',await picture(index))
    const {id,url,width,height,filename} = item
    assert(item.status === 'ready' && id && url && width === 480 && height === 320)
    const title = 'Trial post '+n
    const excerpt = 'Synthetic sample '+n+' for the publishing test.'
    const data = {title,excerpt,featured_image:{provider:'local',id,url,width,height,filename,meta:{storageKey:new URL(url,origin).pathname.split('/').at(-1)}},
      content:[{_type:'block',_key:'para'+n,style:'normal',markDefs:[],
        children:[{_type:'span',_key:'text'+n,marks:[],text:excerpt}]}]}
    const saved = await api('save.'+n,route,'PUT',{_rev:draft._rev,data})
    assert(saved.item.id === draft.item.id && saved._rev)
    const live = await api('publish.'+n,route+'/publish','POST',{_rev:saved._rev})
    assert(live.item.slug === slug && live.item.status === 'published' && live.item.data.title === title)
  }
  return {slugs,page}
}
