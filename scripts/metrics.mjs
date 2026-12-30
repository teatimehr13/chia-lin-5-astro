import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {lab,startDev,astro,digest} from './runtime.mjs'

const project=lab('metrics')
const report={started:new Date(),state:project.id,mode:'astro preview',pages:{}}
const {server:dev,api}=await startDev(project,4618)
try{ await api('/auth/logout','POST',{}) }finally{ await dev.close() }
report.hash=await astro(project,'build')
report.built=new Date()
const preview=await astro(project,'preview',4619)
async function sample(path,status=200,key=path){
  const t=performance.now()
  const res=await fetch('http://localhost:4619'+path,{headers:{'x-lab-probe':'local'},redirect:'manual'})
  const body=await res.text()
  const data={status:res.status,ms:Math.round(performance.now()-t),worker:res.headers.get('x-lab-runtime')==='worker',
    d1:JSON.parse(res.headers.get('x-lab-d1')||'null'),storage:JSON.parse(res.headers.get('x-lab-storage')||'null')}
  ;(report.pages[key]??=[]).push(data)
  assert.equal(res.status,status,key)
  if (data.worker) assert.equal(data.d1?.missing,0,key)
  return body
}
try{
  let photo
  for(let i=0;i<4;i++){
    for(const path of ['/','/en/','/products/','/en/products/','/products/product-70/','/en/products/product-70/','/products/product-81/','/categories/nervous/','/search/?q=AC42570100','/index.json','/sitemap.xml']){
      const body=await sample(path)
      if(path==='/products/product-70/'){
        assert.ok(body.includes('AC42570100'))
        photo=body.match(/src="(\/_emdash\/api\/media\/file\/[\w.-]+)"/)?.[1]
        assert.ok(photo)
      }
    }
    await sample(photo,200,'CMS photo')
    for(const path of ['/products/lab-missing/','/samples/70-1.jpg','/_emdash/api/search?q=70','/sitemap-products.xml'])await sample(path,404)
  }
  report.sameBuild=report.hash===digest(project.dir)
  report.flags=preview.flags()
  report.complete=true
}finally{
  await preview.close()
  report.ended=new Date()
  writeFileSync('evidence/metrics.json',JSON.stringify(report,null,2)+'\n')
  for(const [path,items] of Object.entries(report.pages)){
    console.log(path,items.map(x=>x.worker?x.d1?.queries+'/'+x.d1?.read:'static').join(','))
  }
}
