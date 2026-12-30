import assert from 'node:assert/strict'
import {lab4d} from './d4-model-lab.mjs'
import paths from '../src/site/paths.json' with {type:'json'}
const {origin,save,offline,run,expect,complete}=lab4d('url',4689)
let pending,route
const oldPath=paths.products.find(p=>p.code==='70')
const trigger="CREATE TRIGGER lab_model_redirect BEFORE INSERT ON _emdash_redirects WHEN NEW.auto=1 BEGIN SELECT RAISE(ABORT,'LAB late redirect'); END"
offline(db=>db.exec(trigger))
try {
  await run(async api=>{
    const p=await api('/content/products/product-70')
    route='/content/products/'+p.item.id
    await expect('rename published and change selection together',()=>api(route,'PUT',{_rev:p._rev,slug:'late-renamed',data:{related:[]}}),409,'PUBLIC_URL_LOCKED')
    await expect('metadata in fields',()=>api(route,'PUT',{_rev:p._rev,data:{_slug:'late-renamed'}}),422,'INVALID_SLUG_FIELD')
    assert.equal((await api(route))._rev,p._rev)
    const sample=await api('/content/news_categories','POST',{slug:'test-one',data:{title_zh:'local',title_en:'local'}})
    const path='/content/news_categories/'+sample.item.id
    const saved=await api(path,'PUT',{slug:'before-launch',data:{rank:100},_rev:sample._rev})
    const live=await api(path+'/publish','POST',{_rev:saved._rev})
    assert.equal(live.item.slug,'before-launch')
    save('new category given a slug before first publication',{slug:live.item.slug})
    pending=await api(route,'PUT',{_rev:p._rev,data:{rank:p.item.data.rank===8?9:8}})
  })
  offline(db=>{
    assert.equal(db.prepare("UPDATE revisions SET data=json_set(data,'$._slug','late-renamed') WHERE id=?").run(pending.item.draftRevisionId).changes,1)
  })
  await run(async api=>{
    const start=await api(route)
    await expect('preexisting draft with staged URL rename',()=>api(route+'/publish','POST',{_rev:start._rev}),409,'PUBLIC_URL_LOCKED')
    assert.equal((await api(route)).item.liveRevisionId,pending.item.liveRevisionId)
    const clean=await api(route+'/discard-draft','POST',{_rev:start._rev})
    const next=await api(route,'PUT',{slug:'product-70',data:{rank:12},_rev:clean._rev})
    const published=await api(route+'/publish','POST',{_rev:next._rev})
    assert.equal(published.item.liveRevisionId,next.item.draftRevisionId)
    for(const lang of ['zh','en'])assert.equal((await fetch(origin+oldPath[lang],{redirect:'manual'})).status,200)
    save('same slug, rank change with broken redirect writer',{zh:200,en:200,rank:published.item.data.rank})
    const withdrawn=await api(route+'/unpublish','POST',{_rev:published._rev})
    await expect('rename after withdrawal',()=>api(route,'PUT',{slug:'late-renamed',_rev:withdrawn._rev,data:{rank:23}}),409,'PUBLIC_URL_LOCKED')
  })
}finally{offline(db=>db.exec('DROP TRIGGER IF EXISTS lab_model_redirect'))}
complete()
