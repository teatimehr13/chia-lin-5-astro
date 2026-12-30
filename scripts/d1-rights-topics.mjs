// In-use and unused categories. Use only a disposable copy and a new slug.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { startFour } from './four-lab.mjs'
import { actorRequests } from './d1-rights-auth.mjs'

const port = 4662
const report = { start:new Date(), port, complete:false, actions:[], pages:[] }
const { api, origin, server, project } = await startFour('rights',port,{version:'backup-4b/interactive'})
const { admin } = actorRequests(origin,api,{})
const topic = 'rights-temp', category = '/content/news_categories', article = '/content/news/article-2516'
const page = async (path, expectedStatus, title, present) => {
  const response = await fetch(origin + path,{redirect:'manual'})
  const html = await response.text()
  const contains = html.includes(title)
  report.pages.push({path,status:response.status,contains})
  assert.equal(response.status,expectedStatus,path)
  assert.equal(contains,present,path)
}
const act = async (label,path,method,body,status,code) => {
  const result = await admin(path,method,body)
  report.actions.push({label,status:result.status,code:result.code})
  assert.equal(result.status,status,label)
  assert.equal(result.code,code,label)
  return result.data
}
const publish = async (label,path,current) => {
  await act(label,path+'/publish','POST',{_rev:current._rev},200)
  const next = await api(path)
  assert.equal(next.item.status,'published')
  assert.equal(next.item.draftRevisionId,null)
  return next
}
try {
  report.copy = project.id
  assert.equal(origin,'http://localhost:'+port)
  const original = await api(article)
  assert.ok(!original.item.draftRevisionId && original.item.liveRevisionId)
  const created = await act('create category',category,'POST',{
    slug:topic,locale:'zh-TW',data:{title_zh:'暫用分類',title_en:'Rights temporary',rank:41}
  },201)
  const path = category+'/'+created.item.id
  const live = await publish('publish category',path,created)
  const title = original.item.data.title_zh
  const index = '/news/category/'+topic+'/'
  const update = (label,current,topic_key) => act(label,article,'PUT',{_rev:current._rev,data:{topic_key}},200)
  const protect = async stage => {
    await act(stage+' trash',path,'DELETE',undefined,409,'TOPIC_IN_USE')
    await act(stage+' permanent',path+'/permanent','DELETE',undefined,409,'TOPIC_IN_USE')
    await act(stage+' unpublish',path+'/unpublish','POST',{_rev:live._rev},409,'TOPIC_IN_USE')
    assert.equal((await api(path))._rev,live._rev)
  }
  const first = await update('select in draft',original,topic)
  assert.equal(first.item.liveRevisionId,original.item.liveRevisionId)
  await page(index,200,title,false)
  await protect('draft')
  const published = await publish('publish selection',article,first)
  await page(index,200,title,true)
  const clear = await update('detach in draft',published,'-')
  await protect('published')
  await page(index,200,title,true)
  const done = await publish('publish removal',article,clear)
  await page(index,200,title,false)
  await act('trash unused',path,'DELETE',undefined,200)
  await page(index,404,title,false)
  const missing = async label => {
    await act(label,article,'PUT',{_rev:done._rev,data:{topic_key:topic}},409,'TOPIC_UNAVAILABLE')
    assert.equal((await api(article))._rev,done._rev)
  }
  await missing('reject trashed category')
  await act('restore',path+'/restore','POST',{},200)
  const restored = await api(path)
  assert.equal(restored.item.status,'draft')
  await publish('republish restored',path,restored)
  await page(index,200,title,false)
  await act('trash again',path,'DELETE',undefined,200)
  await act('permanent',path+'/permanent','DELETE',undefined,200)
  await missing('reject removed category')
  report.complete = true
} finally {
  await api('/auth/logout','POST',{}).catch(()=>{})
  await server.close()
  report.flags = server.flags()
  report.end = new Date()
  writeFileSync('evidence/4d/security-rights-topics-'+project.id+'.json', JSON.stringify(report,null,2)+'\n')
}
