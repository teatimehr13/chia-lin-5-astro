// Read-only checks on the approved private version after CMS logout.
// No browser session, material response body or user data persisted.
import {endUser,out} from './p6a-client.mjs'
import {join} from 'node:path'
import {writeFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
const test={at:new Date(),complete:false,observed:[]}
try{
 const {request}=await endUser()
 for(const [label,path] of [
   ['home-zh','/'],['home-en','/en/'],['identity','/_emdash/api/auth/me'],
   ['product-order','/api/catalog-order?collection=products'],['category-order','/api/catalog-order?collection=product_categories'],
   ['withdrawn-draft','/_emdash/api/content/products/trial-edit'],['media-library','/_emdash/api/media'],
   ['category-editor','/_emdash/api/content/product_categories/trial-category-008'],['home-editor','/_emdash/api/content/homepages/home']
 ]){
   await delay(1100)
   const r=await request(path,{headers:{'X-EmDash-Request':'1'}})
   const row={label,status:r.status,noindex:!!r.headers.get('x-robots-tag')?.includes('noindex'),noStore:!!r.headers.get('cache-control')?.includes('no-store')}
   test.observed.push(row)
   if(label==='home-zh'||label==='home-en'){
     assert.equal(r.status,200)
     const section=(await r.text()).split('id="products"')[1]?.split('</section>')[0]??''
     const ids=[...section.matchAll(/href="[^"]*\/drug\/trial-product-(\d{3})\/"/g)].map(m=>Number(m[1]))
     row.featured=ids.length
     row.orderOK=JSON.stringify(ids)===JSON.stringify([8,1,4,2,3,7,5,6])
   }else{
     row.denied=[401,403,404].includes(r.status)
     await r.body?.cancel()
   }
 }
 test.complete=test.observed.every(r=>r.noStore&&r.noindex&&(r.orderOK||r.denied))
 if(!test.complete)process.exitCode=1
}catch(e){test.stopped=e.stack?.match(/p6a-private-reads\.mjs:\d+/)?.[0]??'client';process.exitCode=1}
test.end=new Date()
const file='private-reads-'+Date.now()+'.json'
writeFileSync(join(out,file),JSON.stringify(test,null,2)+'\n',{flag:'wx'})
console.log(file,test.complete,test.observed)
