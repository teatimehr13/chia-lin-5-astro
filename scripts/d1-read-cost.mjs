// Local production previews only. Numbers are D1 counters, not cloud charges.
import {astro,digest} from './runtime.mjs'
import {makeFour} from './four-lab.mjs'
import {databaseFile} from './d1-install.mjs'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,writeFileSync,cpSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import paths from '../fixtures/paths.json' with {type:'json'}
const p=paths.products.find(row=>row.code==='70')
const urls={home:'/',list:'/products/',detail:p.zh,english:p.en,category:paths.categories.find(x=>x.slug==='nervous').zh,
  index:'/index.json',selected:'/api/catalogue.json?lang=zh&code=70',news:'/news/',sitemap:'/sitemap.xml',contact:'/contact/'}
const report={start:new Date(),ok:false,results:[]}
const save=()=>writeFileSync('evidence/4d/reads.json',JSON.stringify(report,null,2))
for(const [mode,port] of [['4b',4685],['4d1',4686],['4d',4687]]){
 const lab=makeFour('cost',port,{version:'backup-4b/interactive',legacy:mode!=='4d'})
 const root='http://localhost:'+port
 if(mode==='4d1')for(const name of ['src','public'])cpSync('../chia-lin-4d1-astro/'+name,resolve(lab.dir,name),{recursive:true})
 if(mode==='4b'){
  for(const name of ['src','public'])cpSync('../chia-lin-4b-astro/'+name,resolve(lab.dir,name),{recursive:true})
  const cfg=resolve(lab.dir,'astro.config.mjs')
  writeFileSync(cfg,readFileSync(cfg,'utf8').replace('toolbar: false,',''))
  const db=new DatabaseSync(databaseFile(lab))
  try{db.exec('DROP INDEX cl_d1_product_code; DROP TABLE chia_reference_write')}finally{db.close()}
 }
 const build=await astro(lab,'build')
 const server=await astro(lab,'preview',port)
 const sample={mode,lab:lab.id,build,probes:{}}
 report.results.push(sample)
 try{
  for(const [name,path] of Object.entries(urls)){
   const url=new URL(path,root)
   assert.equal(url.origin,root)
   const res=await fetch(url,{headers:{'x-lab-probe':'local'},redirect:'manual'})
   const body=await res.text()
   assert.equal(res.status,200,name)
   const metrics=JSON.parse(res.headers.get('x-lab-d1'))
   assert.ok(metrics?.queries>0&&metrics.missing===0&&metrics.written===0)
   if(name==='index')assert.equal(JSON.parse(body).length,176)
   if(name==='selected')assert.equal(JSON.parse(body)[0].code,'70')
   if(name==='sitemap')assert.equal(body.split('<loc>').length-1,466)
   sample.probes[name]={...metrics,bytes:Buffer.byteLength(body),cache:res.headers.get('cache-control'),robots:res.headers.get('x-robots-tag')}
   if(name==='selected') {
     const {code,productId,selectionVersion,wpId}=JSON.parse(body)[0]
     const item={code,productId,selectionVersion,wpId,qty:1}
     for(const [action,path,payload] of [
       ['quote','/api/inquiry/',{consent:true,nonce:'local',website:'',lang:'zh',items:[item]}],
       ...(mode==='4d'?[['lookup','/api/catalogue.json',{lang:'zh',codes:['70']}]]:[])
     ]){
       const r=await fetch(root+path,{method:'POST',headers:{'x-lab-probe':'local',origin:root,'Content-Type':'application/json'},body:JSON.stringify(payload)})
       const response=await r.text()
       assert.equal(r.status,200,action+' status '+r.status)
       const counts=JSON.parse(r.headers.get('x-lab-d1'))
       assert.ok(counts.queries>0&&!counts.missing&&!counts.written)
       sample.probes[action]={...counts,bytes:Buffer.byteLength(response),cache:r.headers.get('cache-control')}
       assert.match(sample.probes[action].cache,/no-store/)
     }
   }
   save()
  }
  const down=await fetch(root+'/index.json',{headers:{'x-lab-probe':'local','x-lab-offline':'local'}})
  assert.equal(down.status,503)
  assert.match(down.headers.get('cache-control')??'',/no-store/)
  sample.unavailable=down.status
  assert.equal(build,digest(lab.dir))
  console.log(mode,sample.probes)
 }finally{await server.close();save()}
}
report.ok=true;report.end=new Date();save()
