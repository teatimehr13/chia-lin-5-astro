// Exercises the verified prebuilt with synthetic local D1, KV, R2, Images.
// No login, no credentials created, no remote fetches.
import assert from 'node:assert/strict'
import {join,resolve} from 'node:path'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {environment} from './p6b-blog.mjs'
const build=process.argv[2]
assert.match(build,/^build-[a-zA-Z0-9]{6}$/)
const base=resolve(import.meta.dirname,'../.local/p6b-blog',build)
assert.equal(fs.realpathSync.native(base),base)
const dir=join(base,'prebuilt/.cloudflare/output/v1')
const json=p=>JSON.parse(fs.readFileSync(p,'utf8'))
const {manifest,outputSHA256}=json(join(base,'manifest.json'))
const cfg=json(join(dir,'workers/default/worker.config.json'))
const origin='https://studio-blog-p6b.henry-web-studio.workers.dev'
const prefix='workers/default/bundle/'
const main=prefix+cfg.manifest.mainModule
const files=Object.keys(manifest)
for(const file of files){
  const path=join(dir,file)
  assert.equal(fs.realpathSync.native(path),path)
  assert.equal(createHash('sha256').update(fs.readFileSync(path)).digest('hex'),manifest[file])
}
const modules=[main,...files.filter(f=>f.startsWith(prefix)&&f!==main)].map(file=>({type:'ESModule',path:join(dir,file)}))
const state=fs.mkdtempSync(join(base,'local-'))
Object.assign(process.env,environment(state))
let blocked=0
const stop=()=>{blocked++;return new Response(null,{status:403})}
const mf=new Miniflare(convertV4MiniflareOptions({
  host:'127.0.0.1',port:0,cf:false,telemetry:{enabled:false},resourcePersistencePath:state,
  workers:[{name:'gateway',modules:true,serviceBindings:{SITE:'blog'},outboundService:stop,
    script:"export default {fetch(r,e){const q=new Request(r);q.headers.set('Host',new URL(q.url).host);return e.SITE.fetch(q)}}"},
    {name:'blog',modules,modulesRoot:join(dir,prefix),compatibilityDate:cfg.compatibilityDate,compatibilityFlags:cfg.compatibilityFlags,
    d1Databases:{DB:'fresh'},kvNamespaces:{SESSION:'fresh'},r2Buckets:{MEDIA:'fresh'},images:{binding:'IMAGES'},outboundService:stop}]
}))
try{
  const db=await mf.getD1Database('DB','blog')
  const statuses={}
  async function request(path,payload){
    const headers={'sec-fetch-site':'same-origin','X-EmDash-Request':'1',Origin:origin,'content-type':'application/json'}
    const r=await mf.dispatchFetch(origin+'/_emdash/api/'+path,{headers,method:payload?'POST':'GET',
      body:payload?JSON.stringify(payload):undefined,redirect:'manual'})
    statuses[path]=r.status
    assert.equal(r.status,200,path)
    return (await r.json()).data
  }
  const status=await request('setup/status')
  assert(status.needsSetup && !status.seedInfo.hasContent && status.authMode==='passkey')
  assert.equal(status.seedInfo.collections,2)
  assert((await request('setup',{title:'Private blog',includeContent:false})).seedComplete)
  const options=await request('setup/admin',{email:'blog@example.invalid',name:'Trial operator'})
  assert.equal(options.options.rp.id,new URL(origin).hostname)
  const row=await db.prepare('SELECT (SELECT count(*) FROM users) AS users,(SELECT count(*) FROM credentials) AS credentials,(SELECT count(*) FROM _emdash_collections) AS collections,(SELECT count(*) FROM _emdash_fields) AS fields,(SELECT count(*) FROM ec_posts) AS posts,(SELECT count(*) FROM ec_pages) AS pages').first()
  console.log({row,statuses,blocked})
  assert.deepEqual(row,{users:0,credentials:0,collections:2,fields:6,posts:0,pages:0})
  assert.equal(blocked,0)
  fs.writeFileSync(join(state,'result.json'),JSON.stringify({build,outputSHA256,statuses,row,blocked},null,2)+'\n',{flag:'wx'})
  console.log('Local check',state)
} finally { await mf.dispose() }
