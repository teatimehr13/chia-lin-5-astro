// Reproduce the control without the URL guard on a disposable copy only.
// scripts/d4-paths.mjs tests the unmodified application against the same fault.
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {lab4d} from './d4-model-lab.mjs'
import paths from '../src/site/paths.json' with {type:'json'}
const formerPath=paths.products.find(row=>row.code==='70')
const {origin,project,save,offline,run,expect,complete}=lab4d('late',4688)
const middleware=project.dir+'/src/middleware.ts'
const source=readFileSync(middleware,'utf8')
assert.match(source,/await publicUrlGuard\(context\)/)
writeFileSync(middleware,source.replace('await publicUrlGuard(context)','undefined'))
const base='/content/products/',nextSlug='d4-late-product'
const trigger="CREATE TRIGGER lab_model_redirect BEFORE INSERT ON _emdash_redirects WHEN NEW.auto=1 BEGIN SELECT RAISE(ABORT,'LAB late redirect'); END"
let route,approved,stale,data
async function read(api,phase){
  const value=await api(route)
  const row=value.item
  const publicRows=[]
  for(const lang of ['zh','en']){
    const prefix=lang==='zh'?'':'/en'
    const result=await fetch(origin+prefix+'/index.json')
    assert.equal(result.status,200)
    const entry=(await result.json()).find(row=>row.code==='70')
    const detail=await fetch(origin+prefix+'/drug/'+nextSlug+'/')
    const html=await detail.text()
    const related=[...html.matchAll(/<article data-code="([^"]+)"/g)].map(m=>m[1])
    const former=await fetch(origin+formerPath[lang],{redirect:'manual'})
    publicRows.push({lang,title:entry.title,categories:entry.categories.map(c=>c.slug),detail:detail.status,related,formerPath:former.status})
  }
  save(phase,{slug:row.slug,live:row.liveRevisionId,draft:row.draftRevisionId??null,approved,publicRows})
  assert.equal(row.liveRevisionId,approved)
  assert.equal(row.slug,nextSlug)
  assert.ok(!row.draftRevisionId)
  for(const [key,val] of Object.entries(data))assert.deepEqual(row.data[key],val)
  for(const row of publicRows){
    assert.equal(row.title,data['title_'+row.lang])
    assert.deepEqual(row.categories,['errr'])
    assert.equal(row.detail,200)
    assert.deepEqual(row.related,['234','233'])
  }
}
offline(db=>db.exec(trigger))
save('post-commit fault point',{trigger})
try{
  await run(async api=>{
    const item=(await api(base+'product-70')).item
    route=base+item.id
    const target=(await api('/content/product_categories/errr')).item.translationGroup
    const related=await Promise.all(['product-234','product-233'].map(async slug=>(await api(base+slug)).item.translationGroup))
    data={title_zh:'D4-LATE',title_en:'D4-LATE-EN',categories:[target],related}
    const pending=await api(route,'PUT',{_rev:(await api(route))._rev,slug:nextSlug,data})
    approved=pending.item.draftRevisionId
    stale=pending._rev
    await expect('redirect failed after native content publication',()=>api(route+'/publish','POST',{_rev:stale}),500)
    await read(api,'immediate readback despite 500')
  })
}finally{
  offline(db=>{
    db.exec('DROP TRIGGER IF EXISTS lab_model_redirect')
    const check=db.prepare(`SELECT e.slug,e.live_revision_id live,e.draft_revision_id draft,
      e.categories=json_extract(r.data,'$.categories') AS categoriesMatch,e.related=json_extract(r.data,'$.related') AS relatedMatch,
      (SELECT count(*) FROM _emdash_redirects WHERE source LIKE '%product-70%') redirects,
      (SELECT count(*) FROM _emdash_content_references) edges,(SELECT count(*) FROM chia_reference_write) held
      FROM ec_products e JOIN revisions r ON r.id=e.live_revision_id WHERE e.code='70'`).get()
    save('stopped after attempted publication',check)
    assert.ok(check.categoriesMatch&&check.relatedMatch&&!check.held&&!check.edges&&!check.redirects)
  })
}
await run(async api=>{
  await read(api,'restart readback without replay')
  await expect('already published draft cannot be retried with stale version',()=>api(route+'/publish','POST',{_rev:stale}),409)
  await read(api,'stale request changed nothing')
})
complete()
