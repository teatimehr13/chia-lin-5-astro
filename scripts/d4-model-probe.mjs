// One-owner probe. No migration of the remaining catalogue. Tests the native
// repository directly, without a site-specific reference lock or transaction.
import {lab,astro,root} from './runtime.mjs'
import {copyFour} from './four-lab.mjs'
import {databaseFile,installD1} from './d1-install.mjs'
import {session} from './local.mjs'
import {DatabaseSync} from 'node:sqlite'
import {writeFileSync,readFileSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
const started=new Date()
const project=lab('full'),port=4670,origin='http://localhost:'+port
copyFour(project)
installD1(project)
const report={started,id:project.id,port,mode:'one product, two JSON fields, native write without reference guard',steps:[]}
const evidence=resolve(root,'evidence/4d')
mkdirSync(evidence,{recursive:true})
const save=(phase,result)=>{
  console.log(phase,result)
  report.steps.push({phase,result})
  writeFileSync(resolve(evidence,'model-probe-'+project.id+'.json'),JSON.stringify(report,null,2)+'\n')
}
const config=resolve(project.dir,'astro.config.mjs')
writeFileSync(config,readFileSync(config,'utf8').replaceAll('4799',String(port)))
writeFileSync(resolve(project.dir,'src/approval/reference.mjs'),'export function withReferenceGuard(context,next){return next()}')
let base,next,staged,route
const run=async fn=>{
  const server=await astro(project,'dev',port)
  try{
    const api=await session({origin})
    try{await fn(api)}
    finally{await api('/auth/logout','POST',{}).catch(()=>{})}
  }finally{await server.close();await delay(2000)}
}
function offline(fn){
  const db=new DatabaseSync(databaseFile(project))
  try{return fn(db)}finally{db.close()}
}
const read=db=>{
  const row=db.prepare("SELECT title_zh, categories, related, live_revision_id live,draft_revision_id draft FROM ec_products WHERE slug='product-70'").get()
  const revision=JSON.parse(db.prepare('SELECT data FROM revisions WHERE id=?').get(row.live).data)
  const out={title_zh:row.title_zh,categories:JSON.parse(row.categories),related:JSON.parse(row.related)}
  for (const [key,v] of Object.entries(out)) assert.deepEqual(revision[key],v)
  assert.ok(!revision._references)
  return {...out,live:row.live,draft:row.draft}
}
const needle="(SELECT live_revision_id FROM ec_products WHERE slug='product-70')"
const interrupts=['lab_probe_live','lab_probe_post','lab_probe_insert','lab_probe_delete','lab_probe_update']
const clear=(db,list=interrupts)=>{for(const name of list)db.exec('DROP TRIGGER IF EXISTS '+name)}
const status=async f=>{try{await f();return 200}catch(e){if(!e.status)throw e;return e.status}}
offline(db=>{
  const owner=db.prepare("SELECT id,live_revision_id live,translation_group FROM ec_products WHERE slug='product-70'").get()
  route='/content/products/'+owner.id
  const data=JSON.parse(db.prepare('SELECT data FROM revisions WHERE id=?').get(owner.live).data)
  for(const field of ['categories','related']){
    db.exec("ALTER TABLE ec_products ADD COLUMN "+field+" JSON DEFAULT '[]'")
    const relation=db.prepare('SELECT id FROM _emdash_relations WHERE slug=?').get('products_'+field)
    const current=db.prepare('SELECT child_group FROM _emdash_content_references WHERE relation_id=? AND parent_group=? ORDER BY sort_order,id').all(relation.id,owner.translation_group).map(x=>x.child_group)
    assert.deepEqual(current,data._references[field])
    db.prepare("UPDATE _emdash_fields SET type='json',column_type='JSON',validation=NULL,default_value='[]' WHERE slug=? AND type='reference'").run(field)
    db.prepare('UPDATE ec_products SET '+field+'=? WHERE id=?').run(JSON.stringify(current),owner.id)
    db.prepare('DELETE FROM _emdash_content_references WHERE relation_id=? AND parent_group=?').run(relation.id,owner.translation_group)
    data[field]=current
  }
  delete data._references
  db.prepare("UPDATE revisions SET data=? WHERE id=?").run(JSON.stringify(data),owner.live)
  const group=(name,slug)=>db.prepare('SELECT translation_group g FROM ec_'+name+' WHERE slug=?').get(slug).g
  next={title_zh:'D4-probe',categories:[group('product_categories','errr')],related:['product-234','product-233'].map(slug=>group('products',slug))}
  db.exec("CREATE TRIGGER lab_probe_live BEFORE UPDATE OF live_revision_id ON ec_products WHEN OLD.slug='product-70' BEGIN SELECT RAISE(ABORT,'probe live'); END")
  db.exec("CREATE TRIGGER lab_probe_post BEFORE UPDATE OF data ON revisions WHEN OLD.id="+needle+" BEGIN SELECT RAISE(ABORT,'probe post'); END")
  for(const op of ['insert','delete','update'])db.exec("CREATE TRIGGER lab_probe_"+op+" BEFORE "+op+" ON _emdash_content_references BEGIN SELECT RAISE(ABORT,'probe edge'); END")
  base=read(db)
  save('original',base)
})
try{
  await run(async api=>{
    const current=await api(route)
    for(const key of ['categories','related'])assert.deepEqual(current.item.data[key],base[key])
    const saved=await api(route,'PUT',{_rev:current._rev,data:next})
    staged={_rev:saved._rev,draft:saved.item.draftRevisionId}
    assert.ok(staged.draft)
    const readback=await api(route)
    for(const [key,val] of Object.entries(next))assert.deepEqual(readback.item.data[key],val)
    save('draft readback',staged)
    const refused=await status(()=>api(route+'/publish','POST',{_rev:staged._rev}))
    save('pre-row abort',refused)
    assert.equal(refused,500)
  })
  offline(db=>{
    const old=read(db)
    save('stopped before restart',old)
    assert.deepEqual(old,{...base,draft:staged.draft})
    clear(db,['lab_probe_live'])
  })
  await run(async api=>{
    const old=await api(route)
    assert.equal(old._rev,staged._rev)
    const pair=await Promise.all([1,2].map(()=>status(()=>api(route+'/publish','POST',{_rev:staged._rev}))))
    save('same version concurrent publish with all edge and post triggers active',pair)
    assert.deepEqual(pair.toSorted(),[200,409])
    const current=await api(route)
    assert.equal(current.item.liveRevisionId,staged.draft)
    assert.ok(!current.item.draftRevisionId)
    for(const [key,val] of Object.entries(next))assert.deepEqual(current.item.data[key],val)
  })
  offline(db=>{
    const final=read(db)
    save('final after second shutdown',final)
    assert.deepEqual(final,{...next,live:staged.draft,draft:null})
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,'ok')
  })
  report.passed=true
}finally{
  offline(db=>clear(db))
  save('finished',{passed:!!report.passed,finished:new Date()})
}
