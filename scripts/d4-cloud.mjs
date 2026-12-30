// No deployment or Wrangler. "root" and full-* read an existing output only.
// "preview" always builds a new isolated full-* and starts a loopback worker.
import {root,digest,astro} from './runtime.mjs'
import {makeFour} from './four-lab.mjs'
import {variant} from '../src/images/pictures.ts'
import {resolve,basename,relative} from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {gzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
assert.equal(basename(root),'chia-lin-5-astro')
const mode=process.argv[2]||'root'
assert.match(mode,/^(root|preview|full-[0-9a-f]{8}-[0-9a-f]{3})$/)
const tag=process.argv[3]||mode
assert.match(tag,/^[a-z0-9-]{1,32}$/)
const output=resolve(root,'evidence/4d/cloud-'+tag+'.json')
assert(!fs.existsSync(output),'Supply another evidence tag')
const startUTC=new Date(),port=4690
const p=mode==='preview'?makeFour('cloud',port):mode==='root'?{dir:root,id:'root'}:{dir:resolve(root,'.local',mode),id:mode}
if(mode==='preview')await astro(p,'build')
const dir=resolve(p.dir,'.cloudflare/output/v1')
const worker=resolve(dir,'workers/default')
const read=f=>fs.readFileSync(f,'utf8')
assert.equal(fs.realpathSync(dir),dir)
const context=JSON.parse(read(resolve(dir,'config.json')))
const config=JSON.parse(read(resolve(worker,'worker.config.json')))
const bindings=Object.fromEntries(Object.entries(config.env).map(([key,v])=>[key,v.type]))
assert.deepEqual(bindings,{DB:'d1',MEDIA:'r2',SESSION:'kv',IMAGES:'images',ASSETS:'assets'})
assert(!Object.values(config.env).some(v=>v.dev?.remote===true))
assert(config.workersDev===false&&config.previewUrls===false&&config.compatibilityFlags.includes('nodejs_compat'))
assert.equal(context.buildContext.mode,'production')
assert(fs.existsSync(resolve(worker,'bundle',config.manifest.mainModule)))
const forbidden=/(^|\/)(\.local|\.env.*|\.dev\.vars.*|\.git|evidence|scripts|fixtures|node_modules|\.npm-cache|backup(?!-[a-zA-Z0-9_-]+\.mjs$)[^/]*|PHASE-.*|.*\.(sqlite.*|sql|map|pem|pfx|key|log|toml|bak|csv|md))($|\/)/i
const files=base=>fs.readdirSync(base,{recursive:true,withFileTypes:true}).filter(d=>{
  assert(!d.isSymbolicLink())
  return d.isFile()
}).map(d=>resolve(d.parentPath,d.name)).sort()
function inspect(name){
  const base=resolve(worker,name)
  const paths=files(base),data=[]
  let maxBytes=0,bytes=0,rootPathHits=0,privateKeyHits=0
  for(const file of paths){
    assert(!forbidden.test(relative(base,file).replaceAll('\\','/')),'unexpected artifact path')
    const b=fs.readFileSync(file)
    data.push(b)
    maxBytes=Math.max(maxBytes,b.length)
    bytes+=b.length
    if(b.includes(root)||b.includes(root.replaceAll('\\','/'))||b.includes(root.replaceAll('\\','\\\\')))rootPathHits++
    if(b.includes('-----BEGIN PRIVATE KEY-----')||b.includes('-----BEGIN RSA PRIVATE KEY-----'))privateKeyHits++
  }
  return {files:paths.length,bytes,maxBytes,rootPathHits,privateKeyHits,
    ...(name==='bundle'?{concatenatedGzipBytes:gzipSync(Buffer.concat(data)).length}:{})}
}
const bundle=inspect('bundle'),assets=inspect('assets')
const sizeOK=bundle.bytes<=64*1024**2&&assets.maxBytes<=25*1024**2
const inputs=base=>{
  const h=createHash('sha256')
  for(const d of ['src','cms','public'])for(const file of files(resolve(base,d)))h.update(relative(base,file)).update(fs.readFileSync(file))
  for(const f of ['package.json','cloudflare.config.ts','tsconfig.json'])h.update(fs.readFileSync(resolve(base,f)))
  return h.digest('hex')
}
const report={startUTC,site:p.id,outputSHA256:digest(p.dir),sourceExcludingAstroConfigSHA256:inputs(p.dir),
  astroConfigSHA256:createHash('sha256').update(read(resolve(p.dir,'astro.config.mjs'))).digest('hex'),
  producer:context.producer,production:true,workersDev:config.workersDev,previewUrls:config.previewUrls,bindings,
  compatibilityDate:config.compatibilityDate,flags:config.compatibilityFlags,bundle,assets,
  localSizeEstimateOnly:{free:sizeOK&&assets.files<=20000,paid:sizeOK&&assets.files<=100000}}
if(mode==='preview'){
  const server=await astro(p,'preview',port)
  const base='http://localhost:'+port
  report.http={}
  try{
    async function sample(label,path,status,headers={}){
      const u=new URL(path,base)
      assert.equal(u.origin,base)
      const r=await fetch(u,{redirect:'manual',headers})
      const b=Buffer.from(await r.arrayBuffer())
      const header=n=>r.headers.get(n)
      report.http[label]={status:r.status,cache:header('cache-control'),cookie:r.headers.has('set-cookie'),
        vary:header('vary'),noindex:header('x-robots-tag')?.includes('noindex')??false,
        type:header('content-type')?.split(';')[0],bytes:b.length}
      if(status)assert.equal(r.status,status,label)
      return b
    }
    for(const [key,path] of Object.entries({home:'/',en:'/en/',products:'/products/',news:'/news/',contact:'/contact/',
      index:'/index.json',sitemap:'/sitemap.xml',enIndex:'/en/index.json'}))await sample(key,path,200)
    await sample('blockedDev','/_emdash/api/auth/dev-bypass',403)
    await sample('authMode','/_emdash/api/auth/mode')
    await sample('anonymousAdmin','/_emdash/admin/')
    await sample('offline','/offline/',200)
    await sample('style','/mix/site.css',200)
    await sample('outage','/index.json',503,{'x-lab-probe':'local','x-lab-offline':'local'})
    const cards=JSON.parse(await sample('catalogue','/api/catalogue.json?lang=zh',200))
    const file=cards.find(r=>r.code==='70').photo
    await sample('original',file,200)
    await sample('image',variant(file,240,85),200)
    await sample('badImage','/_image?href=invalid',400)
    for(const key of ['home','en','products','news','contact','index','enIndex','sitemap','catalogue','outage','badImage'])
      assert.match(report.http[key].cache||'',/no-store/,key)
    assert.equal(report.http.blockedDev.cookie,false)
    for(const key of ['anonymousAdmin','authMode','blockedDev'])assert.match(report.http[key].cache||'',/private, no-store/,key)
    assert.equal(digest(p.dir),report.outputSHA256)
  }finally{await server.close()}
}
report.endUTC=new Date()
fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log(report)
