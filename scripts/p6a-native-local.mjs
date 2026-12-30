// Exercise the actual prebuilt worker locally with a temporary test key pair and blank D1.
// Outbound traffic never leaves Miniflare. No browser cookies, Access tokens or cf CLI.
import {Miniflare,convertV4MiniflareOptions,Log,LogLevel} from 'miniflare'
import {randomBytes} from 'node:crypto'
import {generateKeyPair,SignJWT,exportJWK} from 'jose'
import {join,resolve} from 'node:path'
import {readFileSync,mkdtempSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {recheck} from './p5-cloud-check.mjs'
const root=resolve(import.meta.dirname,'..')
const get=p=>JSON.parse(readFileSync(p,'utf8'))
const base=join(root,'.local/p6a-iyA3Oa/chia-lin-5-astro'),id='cloud-F50jwr'
const {outputSHA256}=recheck(base,id)
assert.equal(outputSHA256,'e1c243ae2fe9df965328d2313524dd2f21f993704586a7e5f0f8cc29c5a3442f')
const {team,audience}=get(join(root,'.local/p6a-control/chia-lin-trial-p6a-policy.json'))
const basePath=join(base,'.local',id)
const {origin,manifest}=get(join(basePath,'manifest.json'))
const dir=join(basePath,'prebuilt/.cloudflare/output/v1')
const cfg=get(join(dir,'workers/default/worker.config.json'))
const prefix='workers/default/bundle/',entry=prefix+cfg.manifest.mainModule
const modules=[entry,...Object.keys(manifest).filter(f=>f.startsWith(prefix)&&f!==entry)].map(f=>({type:'ESModule',path:join(dir,f)}))
const {privateKey,publicKey}=await generateKeyPair('RS256')
const pub={...await exportJWK(publicKey),kid:'local',alg:'RS256',use:'sig'}
const synthetic=await new SignJWT({type:'app',email:'sample@example.invalid',sub:'local-only'})
 .setIssuedAt().setExpirationTime('2m').setIssuer('https://'+team).setAudience([audience])
 .setProtectedHeader({alg:'RS256',kid:'local'}).sign(privateKey)
const state=mkdtempSync(join(root,'.local/p6a-sim-'))
const proof={at:new Date(),outputSHA256,localOnly:true,simulatedJWKS:0,other:0,checks:[],complete:false}
const localOnly=req=>{
  if(req.url==='https://'+team+'/cdn-cgi/access/certs'){
    proof.simulatedJWKS++
    return Response.json({keys:[pub]})
  }
  proof.other++
  return new Response(null,{status:403})
}
const mf=new Miniflare(convertV4MiniflareOptions({
  host:'127.0.0.1',port:4887,cf:false,telemetry:{enabled:false},log:new Log(LogLevel.NONE),resourcePersistencePath:state,
  workers:[{name:'gate',modules:true,serviceBindings:{SITE:'test'},outboundService:localOnly,
    script:"export default {fetch(r,e){const q=new Request(r);q.headers.set('Host',new URL(q.url).host);return e.SITE.fetch(q)}}"},
    {name:'test',modules,modulesRoot:join(dir,prefix),compatibilityDate:cfg.compatibilityDate,compatibilityFlags:cfg.compatibilityFlags,
    bindings:{CHIA_SETUP_SECRET:randomBytes(32).toString('hex'),CHIA_SETUP_UNTIL:new Date(Date.now()+480000).toISOString()},
    d1Databases:{DB:'empty'},kvNamespaces:{SESSION:'fresh'},r2Buckets:{MEDIA:'empty'},images:{binding:'IMAGES'},outboundService:localOnly}]
}))
try{
 const db=await mf.getD1Database('DB','test')
 async function getStatus(path,want,auth=true,payload){
   const headers={'sec-fetch-site':'same-origin','X-EmDash-Request':'1',Origin:origin,'content-type':'application/json'}
   if(auth)headers['Cf-Access-Jwt-Assertion']=synthetic
   const r=await mf.dispatchFetch(origin+'/_emdash/'+path,{method:payload?'POST':'GET',headers,body:payload?JSON.stringify(payload):undefined,redirect:'manual'})
   const text=await r.text()
   const row=await db.prepare("SELECT count(*) AS tables FROM sqlite_schema WHERE type='table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'").first()
   const step={path,auth,status:r.status,...row}
   proof.checks.push(step)
   console.log(step)
   assert.equal(r.status,want)
   if(r.status===200&&path==='admin/setup'){
     assert(text.includes('檢查資料庫狀態'))
     const script=text.match(/<script [^>]*>([\s\S]*?)<\/script>/)?.[1]
     assert(script&&!script.includes('__name'))
     new Function(script)
   }else if(r.status===200)return JSON.parse(text).data
 }
 await getStatus('admin/setup',403,false)
 await getStatus('admin/setup',200)
 assert.equal(proof.checks.at(-1).tables,0)
 assert((await getStatus('api/setup/status',200)).needsSetup)
 const row=await db.prepare('SELECT (SELECT count(*) FROM users) AS users,(SELECT count(*) FROM credentials) AS credentials,(SELECT count(*) FROM _emdash_collections) AS collections,(SELECT count(*) FROM _emdash_fields) AS fields,(SELECT count(*) FROM ec_products) AS products').first()
 proof.afterStatus=row
 console.log(row)
 assert.deepEqual(row,{users:0,credentials:0,collections:7,fields:82,products:0})
 assert((await getStatus('api/setup',200,true,{title:'Private test catalogue',includeContent:false})).seedComplete)
 assert((await getStatus('api/setup/admin',200,true,{email:'operator-6a@example.invalid',name:'Trial operator'})).options.rp.id===new URL(origin).hostname)
 assert(proof.other===0&&proof.simulatedJWKS>0)
 proof.complete=true
}finally{
 await mf.dispose()
 const result='native-local-'+Date.now()+'.json'
 writeFileSync(join(root,'evidence/6a/cloud',result),JSON.stringify(proof,null,2)+'\n',{flag:'wx'})
 console.log(result)
}
