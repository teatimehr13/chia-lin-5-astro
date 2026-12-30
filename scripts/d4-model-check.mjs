// Start with a real pre-conversion draft that only replaces one relation.
// No pharmaceutical text is changed in this exercise.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {lab4d} from './d4-model-lab.mjs'
import {installD4} from './d4-model.mjs'

const {project,save,offline,run,expect,complete}=lab4d('pending',4670,true)
const guard=resolve(project.dir,'src/approval/reference.mjs')
const original=readFileSync(guard)
const p='/content/products/',c='/content/product_categories/'
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const before=db=>{
  const rows=['ec_products','ec_product_categories','ec_homepages','revisions','_emdash_fields',
    '_emdash_content_references','_emdash_relations'].map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY id').all())
  return {hash:hash(rows),references:rows[4].filter(r=>r.type==='reference').length,
    edges:rows[5].length,relations:rows[6].length}
}
let route,refId,approved,legacy,selected,identity,news
// Only this private pre-conversion test server uses EmDash's native relation
// writer. Restore the production candidate's guard before any converted run.
writeFileSync(guard,'export function withReferenceGuard(context,next){return next()}')
try{
  await run(async api=>{
    const src=await api(p+'product-70')
    route=p+src.item.id
    const ref=(await api(p+'product-81')).item
    refId=ref.id
    selected=[ref.translationGroup]
    const pending=await api(route,'PUT',{_rev:src._rev,data:{},references:{related:[ref.id]}})
    approved=pending.item.draftRevisionId
    assert.ok(approved)
    assert.equal(pending.item.liveRevisionId,src.item.liveRevisionId)
    identity={live:src.item.liveRevisionId,draft:approved,rev:pending._rev}
    news=hash((await api('/content/news/article-2729')).item.data)
    save('old native draft',identity)
  })
}finally{writeFileSync(guard,original)}
const raw=offline(db=>{
  const live=JSON.parse(db.prepare('SELECT data FROM revisions WHERE id=?').get(identity.live).data)
  const pending=JSON.parse(db.prepare('SELECT data FROM revisions WHERE id=?').get(approved).data)
  assert.deepEqual(pending._references.related,selected)
  assert.equal(pending._references.categories,undefined)
  legacy={categories:live._references.categories,related:live._references.related}
  assert.deepEqual(legacy.related,[])
  save('legacy ordered selection',{legacy,partial:pending._references,baseline:pending._referencesBaseline})
  db.exec("CREATE TRIGGER lab_model_migration BEFORE UPDATE OF data ON revisions BEGIN SELECT RAISE(ABORT,'LAB migrate interrupted'); END")
  return before(db)
})
try{
  assert.throws(()=>installD4(project),/LAB migrate interrupted/)
}finally{
  offline(db=>{
    db.exec('DROP TRIGGER IF EXISTS lab_model_migration')
    const rollback=before(db)
    save('schema, rows and relations after forced installation rollback',{raw,rollback})
    assert.deepEqual(rollback,raw)
  })
}
const conversion=installD4(project)
const repeat=installD4(project)
assert.equal(conversion.converted,true)
assert.equal(repeat.converted,false)
assert.deepEqual(repeat.after,conversion.before)
assert.ok(conversion.after.pending.includes('article-2729')&&conversion.after.pending.includes('product-70'))
save('partial draft converted once, second pass verified', {conversion,repeatedWrite:repeat.converted})
offline(db=>{
  const state=db.prepare("SELECT categories,related,live_revision_id live,draft_revision_id draft FROM ec_products WHERE slug='product-70'").get()
  const pending=JSON.parse(db.prepare('SELECT data FROM revisions WHERE id=?').get(approved).data)
  assert.equal(state.live,identity.live)
  assert.equal(state.draft,approved)
  assert.deepEqual(JSON.parse(state.categories),legacy.categories)
  assert.deepEqual(JSON.parse(state.related),legacy.related)
  assert.deepEqual(pending.categories,legacy.categories)
  assert.deepEqual(pending.related,selected)
  assert.ok(!pending._references&&!pending._referencesBaseline)
  const inUse=db.prepare("SELECT (SELECT count(*) FROM ec_products e,json_each(e.related) j WHERE j.value=?) + (SELECT count(*) FROM ec_homepages e,json_each(e.featured) j WHERE j.value=?) n").get(selected[0],selected[0]).n
  assert.equal(inUse,0)
  save('pending target has no other published owner',{state,pending:{categories:pending.categories,related:pending.related},inUse})
})
await run(async api=>{
  const current=await api(route)
  assert.equal(current._rev,identity.rev)
  assert.equal(current.item.liveRevisionId,identity.live)
  assert.equal(current.item.draftRevisionId,approved)
  assert.deepEqual(current.item.data.categories,legacy.categories)
  assert.deepEqual(current.item.data.related,selected)
  assert.equal(news,hash((await api('/content/news/article-2729')).item.data))
  save('restart preserves pending revision, order, news and version',identity)
  await expect('pending-only reference blocks delete',()=>api(p+refId,'DELETE'),409,'PRODUCT_IN_USE')
  await expect('pending-only reference blocks permanent delete',()=>api(p+refId+'/permanent','DELETE'),409,'PRODUCT_IN_USE')
  await expect('old form must reload',()=>api(route,'PUT',{_rev:current._rev,data:{},references:{related:[]}}),422,'LEGACY_REFERENCE')
  const invalid=[
    ['non-array',{related:selected[0]},422],['object',{related:[{id:refId}]},422],
    ['duplicate',{related:[...selected,...selected]},422],['wrong collection',{categories:selected},409],
    ['self',{related:[current.item.translationGroup]},422],['unknown',{related:['D4-gone']},409],
    ['null',{categories:null},422],['staged metadata',{_references:{categories:[]}},422]
  ]
  for(const [label,data,code] of invalid){
    await expect('invalid '+label,()=>api(route,'PUT',{_rev:current._rev,data}),code)
    assert.equal((await api(route))._rev,current._rev)
  }
  const top=await api(c+'nervous')
  const child=await api(c+'antidepressants')
  await expect('category cycle blocked',()=>api(c+top.item.id,'PUT',{_rev:top._rev,data:{parent:[child.item.translationGroup]}}),422,'CATEGORY_CYCLE')
  await expect('two parents blocked',()=>api(c+top.item.id,'PUT',{_rev:top._rev,data:{parent:legacy.categories}}),422,'INVALID_REFERENCE')
  await expect('publish migrated selection',()=>api(route+'/publish','POST',{_rev:current._rev}),200)
  const active=await api(route)
  assert.deepEqual(active.item.data.categories,legacy.categories)
  assert.deepEqual(active.item.data.related,selected)
  assert.equal(active.item.liveRevisionId,approved)
  assert.ok(!active.item.draftRevisionId)
  await expect('published-only reference blocks deletion',()=>api(p+refId,'DELETE'),409,'PRODUCT_IN_USE')
  await expect('trash referring owner',()=>api(route,'DELETE'),200)
  await expect('recoverable owner still protects target',()=>api(p+refId,'DELETE'),409,'PRODUCT_IN_USE')
  await expect('restore referring owner',()=>api(route+'/restore','POST',{}),200)
  const restored=await api(route)
  assert.deepEqual(restored.item.data.related,selected)
  const changed=await api(route,'PUT',{_rev:restored._rev,data:{related:[]}})
  await expect('publish explicit empty array',()=>api(route+'/publish','POST',{_rev:changed._rev}),200)
  assert.deepEqual((await api(route)).item.data.related,[])
  await expect('target released once approved',()=>api(p+refId,'DELETE'),200)
  await expect('soft deleted product unavailable',async()=>api(route,'PUT',{_rev:(await api(route))._rev,data:{related:selected}}),409,'REFERENCE_UNAVAILABLE')
  await expect('delete released target permanently',()=>api(p+refId+'/permanent','DELETE'),200)
  await expect('permanently deleted product unavailable',async()=>api(route,'PUT',{_rev:(await api(route))._rev,data:{related:selected}}),409,'REFERENCE_UNAVAILABLE')
  assert.equal(news,hash((await api('/content/news/article-2729')).item.data))
})
offline(db=>{
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
  assert.equal(db.prepare('SELECT count(*) n FROM chia_reference_write').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM _emdash_content_references').get().n,0)
})
complete()
