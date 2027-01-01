import test from 'node:test'
import assert from 'node:assert/strict'
import {newsList} from '../src/topics/news-admin.mjs'

const posts=Array.from({length:213},(_,n)=>({
  id:String(n),data:{article_date:new Date(Date.UTC(2020,0,n+1)).toISOString(),
    topics:[{key:'old'}],topic_key:n%2?'new':''}
}))
function fixture(topic){
  const calls=[]
  const read=async (type,options)=>{
    calls.push({type,...options})
    const offset=(options.page-1)*options.limit
    return {items:posts.slice(offset,offset+options.limit),total:posts.length}
  }
  const react={useState:()=>[topic],useEffect:()=>{},createElement:()=>{}}
  const query=()=>({data:[{slug:'old',data:{title_zh:'原分類'}},{slug:'new',data:{title_zh:'新分類'}}]})
  return {...newsList('news',react,query,read),calls}
}
test('消息先按顯示日期排序再分頁，跨 100 筆保留搜尋與狀態',async()=>{
  const {fetchPage,calls}=fixture('')
  const result=await fetchPage('news',{page:2,limit:20,orderBy:'article_date',order:'desc',search:'公告',status:'published'})
  assert.equal(result.total,213)
  assert.deepEqual(result.items,posts.slice(173,193).reverse())
  assert.deepEqual(calls.map(o=>o.page),[1,2,3])
  assert(calls.every(o=>o.limit===100&&o.search==='公告'&&o.status==='published'))
})
test('消息分類篩選支援舊文章與新指定的分類，末頁與無結果不混入其他分類',async()=>{
  for(const [topic,total,ids] of [['old',107,[200,202,204,206,208,210,212]],['new',106,[201,203,205,207,209,211]],['-',0,[]]]){
    const {fetchPage,decorate}=fixture(topic)
    const result=await fetchPage('news',{page:6,limit:20,orderBy:'article_date',order:'asc'})
    assert.equal(result.total,total)
    assert.deepEqual(result.items.map(o=>Number(o.id)),ids)
    assert(decorate(result.items).every(o=>o.data.topic_label===(topic==='old'?'原分類':'新分類')))
  }
})
