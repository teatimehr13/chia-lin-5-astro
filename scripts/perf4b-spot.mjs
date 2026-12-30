// Fresh, isolated rebuild of the integrated source after bilingual pagination changes.
// Keep previous measurements intact and verify D1 equivalence for representative pages.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { prepare,read,save,serve } from './perf4b-build.mjs'
import { sample,targets } from './perf4b.mjs'
import { indexFour } from './perf4b-index.mjs'

const primary=read('http-after')
const result={start:new Date(),previous:primary.build,rows:{},complete:false}
result.updated=await prepare('after', async project=>{
  result.index=await indexFour(resolve(project.dir,'.local/db',project.id))
})
const server=await serve('after',result.updated)
try{
  await sample(server.origin,'home','/',true)
  for(const key of ['home','list','detail','news','category','contact','missing','quote','saved']) {
    const current=await sample(server.origin,key,targets('after')[key],true)
    const previous=primary.probes[key][0]
    result.rows[key]={previous,current,deltaBytes:current.bytes-previous.bytes}
    assert.deepEqual(current.d1,previous.d1,key)
    assert.equal(current.items,previous.items,key)
    console.log(key,current.d1,current.bytes,current.bytes-previous.bytes)
  }
  server.verify()
  result.complete=true
}finally{
  result.finish=new Date()
  save('spot',result)
  await server.close()
}
