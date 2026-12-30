// Read-only per-asset summary via approved Access CLI. No response body or ETag is logged.
import {endUser,out,origin} from './p6a-client.mjs'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
const start=Date.now()
const timing={at:new Date(start),complete:false,rows:[]}
const wait=()=>new Promise(resolve=>setTimeout(resolve,1200))
try{
 const mode=process.argv[2]
 assert(['private','qa'].includes(mode))
 const client=await endUser(false,mode==='qa')
 timing.phase=mode
 const files=JSON.parse(readFileSync(join(out,'assets-ycHotW-bootstrap.json'))).samples
 const paths=['/robots.txt','/mix/site.css','/mix/site.js','/optimized/briefing.webp-1024.webp','/mix/common/dm-sans.woff2','/_astro/admin-registry.Do6yZeaB.js']
 assert.deepEqual(files.map(f=>f.path),paths)
 for(const sample of files){
   const path=sample.path
   const send=async tag=>{
     await wait()
     const at=new Date()
     const response=await client.request(path,{headers:tag?{'If-None-Match':tag}:{}})
     assert.equal(response.url,origin+path)
     const data=new Uint8Array(await response.arrayBuffer())
     const cc=response.headers.get('cache-control')??''
     const cache=response.headers.get('cf-cache-status')
     const hashed=response.headers.get('etag')
     const row={at,path,status:response.status,conditional:!!tag,bytes:data.byteLength,etag:!!hashed,
       private:/\bprivate\b/i.test(cc),immutable:/\bimmutable\b/i.test(cc),mustRevalidate:/\bmust-revalidate\b/i.test(cc),
       noStore:/no-store/i.test(cc),maxAge:cc.match(/(?:^|[,\s])max-age=(\d+)/i)?.[1]??null,
       noindex:/noindex/i.test(response.headers.get('x-robots-tag')??''),
       cache:['HIT','MISS','BYPASS','REVALIDATED','DYNAMIC','EXPIRED'].includes(cache)?cache:null,
       matchesSample:response.status===200?createHash('sha256').update(data).digest('hex')===sample.sha256:null}
     timing.rows.push(row)
     assert(response.status===200||tag&&response.status===304&&data.byteLength===0)
     return hashed
   }
   const etag=await send()
   if(etag&&[paths[1],paths[3],paths[5]].includes(path))await send(etag)
 }
 timing.complete=true
}catch(e){timing.stop=e.stack?.match(/p6a-edge-cache\.mjs:\d+/)?.[0]??'client';process.exitCode=1}
timing.end=new Date()
const file='edge-cache-'+start+'.json'
writeFileSync(join(out,file),JSON.stringify(timing,null,2)+'\n',{flag:'wx'})
console.log(file,timing.complete,timing.stop,timing.rows.map(r=>[r.status,r.conditional,r.matchesSample,r.maxAge,r.cache]))
