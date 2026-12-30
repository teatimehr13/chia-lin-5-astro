// Exactly three fixed batches. A failed write never creates an extra attempt.
// The dev server only initializes a new disposable state. It is stopped before
// the build. Only the single built preview owns that state throughout the run.
import { lab, astro, digest } from './runtime.mjs'
import { cloneState } from './load-lab.mjs'
import { localBrowser } from './browser.mjs'
import { base, session } from './local.mjs'
import { stats } from './serial-stats.mjs'
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { writeFileSync,appendFileSync,existsSync } from 'node:fs'
const smoke=process.argv.includes('--smoke')
const prefix=smoke?'.local/serial-smoke':'evidence/serial'
const raw=prefix+'.ndjson'
if(!smoke) assert.ok(!existsSync(raw)&&!existsSync(prefix+'.json'),'Archive the completed evidence before another run')
const project=lab('serial')
const metadata={started:new Date(),state:project.id,smoke,port:4614,mode:'astro preview',source:'single local workerd, no cloud',batchCount:smoke?1:3,
  size:smoke?3:100,pauseMs:smoke?100:1500,breakMs:15000,fullEvery:10,batches:[]}
const save=()=>writeFileSync(prefix+'.json',JSON.stringify(metadata,null,2))
cloneState(project)
const origin='http://localhost:4613'
const dev=await astro(project,'dev',4613)
const ids={products:{}}
let token
try {
  const api=await session({origin})
  for(const code of ['70','81','230']){
    const hit=(await api(base+'?locale=zh-TW&limit=100&q='+code)).items.find(i=>i.slug==='product-'+code)
    assert.equal(hit.data.code,code)
    ids.products[code]=hit.id
  }
  metadata.initialProducts=175
  const email=project.id+'@example.invalid'
  const invite=await api('/auth/invite','POST',{email,role:40})
  const message=(await api('/dev/emails')).items.find(x=>x.message.to===email)?.message
  const href=invite.inviteUrl||message?.text.split(/\s+/).find(x=>x.includes('?token=') || x.includes('&token='))
  // The private master may have saved the initial 4624 canonical site URL.
  // Never follow the invitation. Complete the local invite on this copy only.
  assert.ok(href && [origin,'http://localhost:4624'].includes(new URL(href).origin))
  token=new URL(href).searchParams.get('token')
  assert.ok(token)
  await api('/auth/logout','POST',{})
}finally{await dev.close()}
metadata.initializerStopped=new Date()
metadata.beforeBuild=await astro(project,'build')
metadata.built=new Date()
const preview=await astro(project,'preview',4614)
metadata.pid=preview.pid
const rows=[]
let client
try {
  client=await localBrowser('http://localhost:4614')
  const {page,context}=client
  await page.goto('/robots.txt')
  const cdp=await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{
    protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true
  }})
  async function call(path,method='GET',body){
    const start=performance.now()
    const response=await page.evaluate(async({path,method,body})=>{
      const r=await fetch('/_emdash/api'+path,{method,headers:{'X-EmDash-Request':'1','content-type':'application/json','x-lab-probe':'local'},body:JSON.stringify(body),redirect:'error'})
      const json=await r.json().catch(()=>({}))
      return {data:json.data,status:r.status,error:json.error?.code,meta:JSON.parse(r.headers.get('x-lab-d1')||'null')}
    },{path,method,body}).catch(()=>({status:null,error:'CLIENT'}))
    const {data,...status}=response
    return {data,log:{...status,ms:Math.round(performance.now()-start)}}
  }
  async function request(path,method,body){
    const response=await call(path,method,body)
    if(!response.data)throw Error([method,path,response.log.status,response.log.error].join(' '))
    return response.data
  }
  const name='Serial lab editor'
  const reg=await request('/auth/invite/register-options','POST',{name,token})
  const credential=await page.evaluate(async options=>(await navigator.credentials.create({
    publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(options)
  })).toJSON(),reg.options)
  const signed=await request('/auth/invite/complete','POST',{name,token,credential})
  assert.equal(signed.user.role,40)
  token=undefined
  const logout=async()=>assert.equal((await call('/auth/logout','POST',{})).log.status,200)
  const login=async()=>{
    const challenge=await request('/auth/passkey/options','POST',{})
    const answer=await page.evaluate(async options=>(await navigator.credentials.get({
      publicKey:PublicKeyCredential.parseRequestOptionsFromJSON(options)
    })).toJSON(),challenge.options)
    await request('/auth/passkey/verify','POST',{credential:answer})
    assert.equal((await request('/auth/me')).role,40)
  }
  await logout()
  await login()
  assert.equal((await call('/auth/dev-bypass','POST',{})).log.status,404)
  const ref=(await request(base+'/'+ids.products['70'])).item
  assert.equal(ref.data.code,'70')
  const img=x=>({provider:'local',id:x.id,filename:x.filename,width:x.width,height:x.height})
  const source={...ref.data,code:'SERIAL',title_zh:'本機序列儲存樣本',title_en:'Serial fixture',
    photo:img(ref.data.photo),gallery:ref.data.gallery.map(x=>({photo:img(x.photo)}))}
  // Only the extra unpublished test record gets a synthetic related product.
  const refs={related:[ids.products['81']],categories:ref.references.categories.children.map(x=>x.id)}
  assert.ok(refs.related.length===1&&refs.categories.length===2&&source.gallery.length===3)
  const {item}=await request(base,'POST',{slug:'serial-draft',locale:'zh-TW',data:source,references:refs})
  const path=base+'/'+item.id
  const projectItem=(item)=>({
    ...item.data,
    photo:item.data.photo?.id, gallery:item.data.gallery.map(x=>x.photo.id),
    ...Object.fromEntries(['related','categories'].map(k=>[k,item.references[k].children.map(x=>x.id)]))
  })
  const canonical=(d,r)=>({...d,photo:d.photo.id,gallery:d.gallery.map(x=>x.photo.id),...r})
  let current=await request(path)
  assert.deepEqual(projectItem(current.item),canonical(source,refs))
  assert.equal(current.item.status,'draft')
  metadata.fieldCount=Object.keys(source).length+Object.keys(refs).length
  metadata.firstVersion=current.item.version
  metadata.firstWrite=new Date()
  writeFileSync(raw,'',{flag:smoke?'w':'wx'})
  save()
  for(let b=1;b<=metadata.batchCount;b++){
    if(b>1){
      const last=projectItem(current.item)
      await logout()
      await pause(metadata.breakMs)
      await login()
      current=await request(path)
      assert.deepEqual(projectItem(current.item),last)
    }
    const batch={batch:b,started:new Date(),reopenedVersion:current.item.version}
    metadata.batches.push(batch)
    for(let j=1;j<=metadata.size;j++){
      const i=rows.length+1, full=j===1||j%metadata.fullEvery===0
      const row={i,batch:b,j,full,started:new Date().toISOString(),versionBefore:current.item.version}
      const start=performance.now()
      const marker=project.id+'-'+i
      const small={notes_zh:marker,rank:1000+i}
      const data=full?{...source,...small,notes_en:'Full '+marker,
        packs:[{amount:100+i,unit:'C'}],photo:source.gallery[i%3].photo,
        gallery:i%2?source.gallery.toReversed():source.gallery}:small
      const references=full?{...refs,related:[ids.products[i%2?'81':'230']]}:undefined
      const expected=full?canonical(data,references):{...projectItem(current.item),...small}
      const put=await call(path,'PUT',{_rev:current._rev,data,references})
      row.put=put.log
      row.versionAck=put.data?.item?.version??null
      let get=await call(path)
      row.get=get.log
      if(!get.data?.item){
        await pause(500)
        get=await call(path)
        row.recheck=get.log
      }
      const read=get.data?.item
      row.versionAfter=read?.version??null
      row.readback=read?.data?.notes_zh??null
      row.expected=marker
      row.differences=read ? Object.keys(expected).filter(k=>!isDeepStrictEqual(expected[k],projectItem(read)[k])) : []
      const match=read&&read.slug==='serial-draft'&&read.status==='draft'&&row.differences.length===0
      const ack=put.log.status===200&&put.data?.item?.id===item.id
      row.result=!read?'unknown':!match?(ack?'mismatch':put.log.status&&read.version===row.versionBefore?'failed':'unknown')
        :ack&&row.get.status===200&&row.versionAfter>row.versionBefore&&row.versionAck===row.versionAfter?'verified':'unconfirmed'
      row.elapsedMs=Math.round(performance.now()-start)
      row.finished=new Date().toISOString()
      appendFileSync(raw,JSON.stringify(row)+'\n')
      rows.push(row)
      // Never retry a PUT. Only the newly fetched revision is used for the next attempt.
      if(!read||read.id!==item.id||read.status!=='draft')throw Error('Cannot confirm safe draft after readback')
      current=get.data
      if(smoke||row.result!=='verified'||j%25===0)console.log('attempt',i,row.result,row.versionBefore,row.versionAck,row.versionAfter,row.differences)
      if(j<metadata.size)await pause(metadata.pauseMs)
    }
    batch.finished=new Date()
    save()
  }
  metadata.lastWrite=new Date()
  await logout()
  metadata.flags=preview.flags()
  metadata.afterBuild=digest(project.dir)
  assert.equal(metadata.beforeBuild,metadata.afterBuild)
  metadata.completed=true
}finally{
  await client?.browser.close()
  await preview.close()
  metadata.finished=new Date()
  metadata.stats=stats(rows)
  save()
  console.log('attempts',rows.length,'verified',metadata.stats.verified)
}
