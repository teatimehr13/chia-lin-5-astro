import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join, relative } from 'node:path'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import { startupHash } from './p5-init.mjs'
import { rules } from './p5-cloud.mjs'
import inputs from '../ops/cloud-inputs.json' with {type:'json'}

const read = file => fs.readFileSync(file,'utf8')
const sha = value => createHash('sha256').update(value).digest('hex')
const json = file => JSON.parse(read(file))
const slashes = path => path.replaceAll('\\','/')
export function guard(name,bytes) {
  assert.ok(/^(?:config\.json|workers\/default\/(?:worker\.config\.json|bundle\/(?:chunks\/)?[\w.-]+\.mjs|assets\/(?:_headers|robots\.txt|(?:en\/)?offline\/index\.html|(?:_astro|mix|optimized)\/[\w./-]+\.(?:css|js|svg|ico|png|jpg|woff2|webp))))$/.test(name),'Unexpected output: '+name)
  assert.ok(!/(?:^|\/)(?:\.|backup\/|fixtures\/|evidence\/|scripts\/|node_modules\/|.*\.test\.)/.test(name),'Private output path')
  const text=bytes.toString('latin1')
  const forbidden={
    home: /(?:[a-z]:[\\\/]+(?:users|documents and settings|windows)[\\\/]|(?<![\w-])\/(?:Users|home)\/[\w.-]+\/|%3A%2FUsers%2F|\.local[\\\/]+cloud-|chia-lin-[45][\w-]*-astro[\\\/])/i,
    probe:/x-lab-(?:probe|storage|reference|offline|runtime|d1)|Simulated lab DB outage|CHIA_TEST_SINK|["']CHIA_(?:LOCAL_PROBE|DEV_LAB)["']\s*:\s*true/i,
    state:/SQLite format 3\x00|^INSERT INTO ["']?(?:users|credentials|ec_products)\b|-----BEGIN (?:[\w -]+ )?PRIVATE KEY-----|(?:BREVO_API_KEY|RESEND_API_KEY|CHIA_SETUP_SECRET|CLOUDFLARE_API_TOKEN|EMAIL_SMTP_PASS|TURNSTILE_SECRET|INQUIRY_HASH_KEY|LINE_CHANNEL_ACCESS_TOKEN)\s*[:=]\s*["']?[\w.-]{18,}/im,
    local:/https?:\/\/(?:localhost|127\.0\.0\.1):4[567]\d\d|chia-lin-local-site-|(?:^|\/)(?:fixtures|evidence)\/(?:4d|5)\//i
  }
  for(const [kind,re] of Object.entries(forbidden))assert.ok(!re.test(text),'Unexpected '+kind+' in '+name)
}

export function scan(dir,{omitPrerender=false}={}) {
  const manifest={}
  const metrics=()=>({files:0,bytes:0,maxBytes:0})
  const bundle=metrics(), assets=metrics()
  for(const f of fs.readdirSync(dir,{recursive:true,withFileTypes:true})) {
    assert.ok(f.isDirectory() || f.isFile())
    if(f.isDirectory())continue
    const path=join(f.parentPath,f.name), name=slashes(relative(dir,path))
    if(omitPrerender && name.startsWith('workers/prerender/'))continue
    assert.equal(fs.realpathSync.native(path),path)
    const data=fs.readFileSync(path)
    guard(name,data)
    manifest[name]=sha(data)
    const stat=name.includes('/bundle/')?bundle:name.includes('/assets/')?assets:null
    if(stat) {
      stat.files++
      stat.bytes+=data.length
      stat.maxBytes=Math.max(stat.maxBytes,data.length)
    }
  }
  const outputSHA256=sha(JSON.stringify(Object.entries(manifest).sort()))
  assert.ok(bundle.files && assets.files && bundle.bytes<=64*1024**2 && assets.maxBytes<=25*1024**2)
  return {bundle,assets,manifest,outputSHA256}
}

export async function preview(cwd,env,privateMode) {
  const phase=JSON.parse(env.CHIA_CLOUD_PROFILE).phase
  const port=phase==='bootstrap'?4722:phase==='release'?4724:4720
  const host='127.0.0.1',origin='http://'+host+':'+port
  const socket=createServer().listen(port,host)
  await once(socket,'listening')
  await new Promise(resolve=>socket.close(resolve))
  const proc=spawn(process.execPath,['node_modules/astro/bin/astro.mjs','preview','--host',host,'--port',String(port)],{
    cwd,env,stdio:['ignore','pipe','pipe'],windowsHide:true})
  let log=''
  for(const stream of [proc.stdout,proc.stderr])stream.on('data',b=>{log=(log+b).slice(-25000)})
  const end=once(proc,'exit')
  const http={}
  try {
    for(let n=0; n<200 && !log.includes(origin); n++){
      if(proc.exitCode!==null)throw Error('Preview stopped')
      await wait(250)
    }
    assert.ok(log.includes(origin),'Expected local preview')
    for (const [path,expected] of [['/robots.txt',200],['/offline/',200],['/_emdash/api/setup/status',421],['/_emdash/api/auth/dev-bypass',421]]) {
      const response=await fetch(origin+path,{headers:{'x-lab-probe':'local','x-lab-offline':'local'},redirect:'manual',signal:AbortSignal.timeout(10000)})
      const body=await response.text()
      assert.equal(response.status,expected,path)
      const noindex=!!response.headers.get('x-robots-tag')?.includes('noindex')
      if(privateMode || expected===421)assert.ok(noindex,path)
      assert.ok(![...response.headers.keys()].some(key=>key.startsWith('x-lab-')))
      if(expected===421)assert.match(response.headers.get('cache-control')||'',/private.*no-store/)
      if(path==='/robots.txt')assert.equal(body,read(join(cwd,'public/robots.txt')))
      http[path]={status:response.status,noindex}
    }
    return http
  } finally {
    if(proc.exitCode===null && proc.signalCode===null)proc.kill()
    await end
  }
}

// dispatchFetch preserves the simulated HTTPS origin. Nothing is forwarded.
export async function sameOrigin(dir,profile,config,manifest) {
  const { Miniflare,convertV4MiniflareOptions }=await import('miniflare')
  const prefix='workers/default/bundle/'
  const files=Object.keys(manifest).filter(path=>path.startsWith(prefix))
  const entry=prefix+config.manifest.mainModule
  const modules=[entry,...files.filter(path=>path!==entry)].map(file=>({type:'ESModule',path:join(dir,file)}))
  const {compatibilityDate,compatibilityFlags}=config
  // The HTTP listener supplies its own 127.0.0.1 Host. An in-process service
  // binding sets the simulated gateway's canonical Host on the internal hop.
  const mf=new Miniflare(convertV4MiniflareOptions({
    host:'127.0.0.1',port:profile.phase==='bootstrap'?4723:profile.phase==='release'?4725:4721,cf:false,telemetry:{enabled:false},
    workers:[{name:'gateway',modules:true,serviceBindings:{SITE:'site'},
      script:"export default {fetch(r,e){ const req=new Request(r);req.headers.set('Host',new URL(r.url).host); return e.SITE.fetch(req) }}"},
      {name:'site',modulesRoot:join(dir,prefix),
        modules,compatibilityDate,compatibilityFlags,d1Databases:['DB'],kvNamespaces:['SESSION'],r2Buckets:['MEDIA'],
        outboundService:()=>new Response(null,{status:403})}]
  }))
  const result={}
  try {
    for(const path of ['/_emdash/api/auth/dev-bypass','/_emdash/api/setup/status']) {
      const res=await mf.dispatchFetch(profile.origin+path,{redirect:'manual',headers:{'x-lab-probe':'local'}})
      assert.equal(res.status,403)
      assert.ok(res.headers.get('x-robots-tag')?.includes('noindex') &&
        res.headers.get('cache-control')?.includes('no-store') && !res.headers.has('set-cookie') &&
        !res.headers.has('x-lab-runtime'))
      assert.equal((await res.json()).error.code,'RESTRICTED_CHANNEL')
      result[path]=res.status
    }
  } finally {await mf.dispose()}
  return result
}

export async function inspect({input,profile,base,cwd,env,startUTC,root}) {
  const {target,init,snapshot,original}=input
  const {accountId,resources,...worker}=target
  const dir=join(cwd,'.cloudflare/output/v1')
  const context=json(join(dir,'config.json'))
  const config=json(join(dir,'workers/default/worker.config.json'))
  assert.deepEqual(context.settings,{accountId})
  assert.equal(context.buildContext.mode,'production')
  assert.equal(context.buildContext.isPreview,false)
  const bindings={...resources,IMAGES:{type:'images'},ASSETS:{type:'assets'}}
  assert.deepEqual(config,{...worker,workersDev:false,previewUrls:false,env:bindings,
    compatibilityDate:'2026-12-22',compatibilityFlags:['nodejs_compat'],
    manifest:{type:'partial',mainModule:'entry.mjs',modules:{}}})
  const {manifest,...sizes}=scan(dir,{omitPrerender:true})
  assert.ok(sizes.assets.files<=(profile.plan==='free'?20000:100000))
  assert.ok(manifest['workers/default/bundle/entry.mjs'])
  const privateMode=profile.phase!=='release'
  const staleInputs=[]
  for(const [name,sum] of Object.entries(snapshot)){
    assert.equal(sha(fs.readFileSync(join(cwd,name))),sum,'Build input changed')
    if(sha(fs.readFileSync(join(root,name)))!==original[name]) staleInputs.push(name)
    if(name==='public/_headers'){
      const generated='/_astro/*\n  Cache-Control: public, max-age=31536000, immutable\n\n'
      assert.equal(read(join(dir,'workers/default/assets/_headers')).replaceAll('\r',''),
        generated+read(join(cwd,name)).replaceAll('\r',''))
    } else if(name.startsWith('public/'))assert.equal(manifest['workers/default/assets/'+name.slice(7)],sum,'Static file changed: '+name)
  }
  assert.equal(sha(read(join(base,'after-setup.sql'))),startupHash)
  const http=await preview(cwd,env,privateMode)
  const simulatedHTTPS=await sameOrigin(dir,profile,config,manifest)
  const pack=join(base,'prebuilt/.cloudflare/output/v1')
  for(const file of Object.keys(manifest)) {
    const dest=join(pack,file)
    fs.mkdirSync(join(dest,'..'),{recursive:true})
    fs.copyFileSync(join(dir,file),dest,fs.constants.COPYFILE_EXCL)
  }
  assert.deepEqual(scan(pack).manifest,manifest)
  const report={
    startUTC,endUTC:new Date(),node:process.version,astro:json(join(cwd,'node_modules/astro/package.json')).version,
    producer:context.producer,phase:profile.phase,plan:profile.plan,ingress:profile.ingress,
    transport:profile.transport,email:profile.email,limits:config.limits??'platform defaults',
    workersDev:config.workersDev,previewUrls:config.previewUrls,
    bindings:Object.fromEntries(Object.entries(bindings).map(([key,value])=>[key,value.type])),
    files:Object.keys(snapshot).length,sourceSHA256:sha(JSON.stringify(original)),stagedSHA256:sha(JSON.stringify(snapshot)),
    lockSHA256:snapshot['package-lock.json'],seedSHA256:snapshot['cms/seed.json'],init,
    ...sizes,http,simulatedHTTPS,staleInputs,deployAuthorized:false
  }
  fs.writeFileSync(join(base,'manifest.json'),JSON.stringify({manifest,snapshot,original,origin:profile.origin},null,2)+'\n',{flag:'wx'})
  return report
}

export function recheck(root,id) {
  assert.match(id,/^cloud-[a-zA-Z0-9]{6}$/)
  const base=join(root,'.local',id)
  assert.equal(fs.realpathSync.native(base),base)
  const report=json(join(base,'preflight.json'))
  const {manifest,snapshot,original=snapshot,origin}=json(join(base,'manifest.json'))
  const pack=join(base,'prebuilt/.cloudflare/output/v1')
  for(const [dir,expected] of [['prebuilt','.cloudflare'],['prebuilt/.cloudflare','output'],['prebuilt/.cloudflare/output','v1']]) {
    assert.deepEqual(fs.readdirSync(join(base,dir)),[expected],'Unexpected file beside prebuilt output')
  }
  assert.deepEqual(report.staleInputs,[],'Source changes were detected during the build')
  // The two pinned private artifacts predate the new banner and inline product sorter.
  const previous=['752837004a06f4b43679f9875f65de8739f3f3b08b743b0846562397cef98a92',
    '61a75210fd7324f73ff198fcea7db4e037564be7b9d442549502f1f01df6a988'].includes(report.outputSHA256)
  const beforeSorting=previous||report.outputSHA256==='042f1423a742737a8785cc402fd3247fcc554b2dca55cc83c66ec218c05ec3cc'
  const beforeFilters=beforeSorting||report.outputSHA256==='9402403988f4fb04857f06d286231abfaacee0de1e3bf68486dbb6e0563eb5bb'
  const admin72=["src/admin2a/lists.css","src/admin2a/lists.mjs","src/admin2a/settings.css","src/admin2a/settings.mjs","src/site/settings.mjs","src/sorting/Featured.tsx","src/sorting/RankControl.tsx"]
  const expected=inputs.files.filter(f=>!(previous&&f==='public/mix/contact-medicines.svg')&&
    !(beforeSorting&&['src/sorting/ProductTable.tsx','src/sorting/inline.tsx','src/sorting/products.css'].includes(f))&&
    !(beforeFilters&&[...admin72,'src/admin2a/product-filters.mjs','src/admin2a/medicine-tree.mjs','src/admin2a/medicine.css','src/admin2a/gallery.mjs','src/catalog/seo.ts'].includes(f)))
  assert.deepEqual(Object.keys(snapshot),expected)
  assert.deepEqual(Object.keys(original),expected)
  assert.equal(sha(JSON.stringify(original)),report.sourceSHA256)
  assert.equal(sha(JSON.stringify(snapshot)),report.stagedSHA256??report.sourceSHA256)
  for(const [file,sum] of Object.entries(snapshot)) {
    const data=fs.readFileSync(join(root,file))
    assert.equal(sha(data),original[file],'Rebuild for changed input: '+file)
    const transformed=report.phase==='release'&&['public/robots.txt','public/_headers'].includes(file)
    assert.equal(sha(transformed?rules(file,data.toString(),origin,origin):data),sum,'Staged file differs: '+file)
  }
  assert.equal(sha(read(join(base,'after-setup.sql'))),startupHash)
  assert.equal(report.init.sha256,startupHash)
  const scanned=scan(pack)
  assert.deepEqual(scanned.manifest,manifest)
  assert.equal(scanned.outputSHA256,report.outputSHA256)
  return {outputSHA256:report.outputSHA256,sourceSHA256:report.sourceSHA256,startupHash,deployAuthorized:false}
}
if(import.meta.main)console.log(recheck(join(import.meta.dirname,'..'),process.argv[2]))
