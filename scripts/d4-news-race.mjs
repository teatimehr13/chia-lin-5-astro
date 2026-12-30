// REST only. Each run starts with a fresh copy, no changes to the editor.
import assert from 'node:assert/strict'
import {lab4d} from './d4-model-lab.mjs'
const {run,save,complete}=lab4d('newsrace',4670)
const news='/content/news/article-2516',group='/content/news_categories'
async function request(fn){
 try {await fn();return 'ok'} catch(e){
  if(e.status!==409)throw e
  return e.message.match(/"code":"(\w+)"/)?.[1]
 }
}
let last
await run(async api=>{
 const initial=await api(news)
 assert.ok(initial.item.liveRevisionId&&!initial.item.draftRevisionId)
 for(let i=0;i<6;i++){
  const topic_key='race-local-'+i
  const row=await api(group,'POST',{slug:topic_key,locale:'zh-TW',data:{title_zh:'本機驗證',title_en:'Race',rank:45+i}})
  const path=group+'/'+row.item.id
  await api(path+'/publish','POST',{_rev:row._rev})
  const current=await api(news)
  const draft=()=>request(()=>api(news,'PUT',{_rev:current._rev,data:{topic_key}}))
  const remove=()=>request(()=>api(path,'DELETE'))
  const pair=i<2?[i===0?await draft():await remove(),i===0?await remove():await draft()]
     :await Promise.all(i%2?[remove(),draft()]:[draft(),remove()])
  if(i%2)pair.reverse()
  assert.equal(pair.filter(x=>x==='ok').length,1)
  const [edited,deleted]=pair
  const after=await api(news)
  assert.equal(after.item.liveRevisionId,initial.item.liveRevisionId)
  let retry
  if(edited==='ok'){
   assert.ok(['REFERENCE_BUSY','TOPIC_IN_USE'].includes(deleted))
   assert.equal(after.item.data.topic_key,topic_key)
   assert.equal((await api(path)).item.status,'published')
   retry=await remove()
   assert.equal(retry,'TOPIC_IN_USE')
   if(i<5)await api(news+'/discard-draft','POST',{_rev:after._rev})
  }else{
   assert.ok(['REFERENCE_BUSY','TOPIC_UNAVAILABLE'].includes(edited))
   assert.equal(after._rev,current._rev)
   await assert.rejects(()=>api(path),e=>e.status===404)
   retry=await draft()
   assert.equal(retry,'TOPIC_UNAVAILABLE')
   assert.equal((await api(news))._rev,current._rev)
  }
  save(i<2?'ordered':'concurrent',{edited,deleted,retry})
  last={path,topic_key,edited,live:initial.item.liveRevisionId,rev:(await api(news))._rev}
 }
})
await run(async api=>{
 const article=await api(news)
 assert.equal(article._rev,last.rev)
 assert.equal(article.item.liveRevisionId,last.live)
 if(last.edited==='ok'){
   assert.equal(article.item.data.topic_key,last.topic_key)
   assert.equal((await api(last.path)).item.status,'published')
   assert.equal(await request(()=>api(last.path,'DELETE')),'TOPIC_IN_USE')
 }else{
   assert.equal(article.item.draftRevisionId,null)
   await assert.rejects(()=>api(last.path),e=>e.status===404)
 }
 save('restart',{unchanged:true})
})
complete()
