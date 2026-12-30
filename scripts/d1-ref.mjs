// Local fault-injection run. Never attach to a running database.
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {writeFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {makeFour} from './four-lab.mjs'
import {astro,root} from './runtime.mjs'
import {databaseFile} from './d1-install.mjs'
import {session} from './local.mjs'
import {seedMenus} from './nav4b-seed.mjs'
import paths from '../src/site/paths.json' with {type:'json'}

const mode=process.argv[2]??'publish'
const port={publish:4670,post:4671,partial:4672,parallel:4673}[mode]
assert.ok(Number.isInteger(port))
const origin='http://localhost:'+port
const project=makeFour('ref',port,{version:'restored-4b/interactive'})
const report={started:new Date(),mode,id:project.id,steps:[]}
const save=(phase,result)=>{
  report.steps.push({phase,result})
  writeFileSync(root+'/evidence/4d1/ref-'+mode+'.json',JSON.stringify(report,null,2)+'\n')
  console.log(phase,JSON.stringify(result).slice(0,300))
}
const fields=[['products','categories'],['products','related'],['product_categories','parent'],['homepages','featured']]
function audit(db){
  const mismatches=[],totals={}
  for(const [collection,key] of fields) {
    const owners=db.prepare("SELECT e.slug,e.translation_group AS owner,json_extract(r.data,'$._references."+key+"') AS refs "+
      "FROM ec_"+collection+" e LEFT JOIN revisions r ON r.id=e.live_revision_id AND r.entry_id=e.id AND r.collection=? WHERE e.status='published'").all(collection)
    totals[key]=owners.length
    const edges=db.prepare("SELECT child_group FROM _emdash_content_references x JOIN _emdash_relations r ON x.relation_id=r.id WHERE r.slug=? AND x.parent_group=? ORDER BY x.sort_order,x.id")
    for(const row of owners){
      const actual=edges.all(collection+'_'+key,row.owner).map(x=>x.child_group)
      const refs=JSON.parse(row.refs)
      if(JSON.stringify(actual)!==JSON.stringify(refs))
        mismatches.push({slug:row.slug,key,liveCount:refs?.length??null,edgeCount:actual.length})
    }
  }
  const integrity=db.prepare('PRAGMA integrity_check').get().integrity_check
  const held=db.prepare('SELECT count(*) n FROM chia_reference_write').get().n
  const injected=db.prepare("SELECT count(*) n FROM sqlite_schema WHERE type='trigger' AND name LIKE 'lab_ref_%'").get().n
  return {totals,mismatches,integrity,held,injected}
}
const targets={products:'product-70',product_categories:'hydrogel-patches',homepages:'home'}
const triggers={
  publish:Object.entries(targets).map(([collection,slug])=>"CREATE TRIGGER lab_ref_"+collection+" BEFORE UPDATE OF live_revision_id ON ec_"+collection+
    " WHEN OLD.slug='"+slug+"' BEGIN SELECT RAISE(ABORT,'LAB stage before live pointer'); END"),
  post:["CREATE TRIGGER lab_ref_post BEFORE UPDATE OF data ON revisions WHEN EXISTS "+
    "(SELECT 1 FROM ec_products WHERE slug='product-70' AND live_revision_id=OLD.id) BEGIN SELECT RAISE(ABORT,'LAB revision completion'); END"],
  partial:["CREATE TRIGGER lab_ref_partial BEFORE DELETE ON _emdash_content_references WHEN OLD.parent_group="+
    "(SELECT translation_group FROM ec_products WHERE slug='product-70') BEGIN SELECT RAISE(ABORT,'LAB edge replacement'); END"],
  parallel:[]
}[mode]
let featuredIds
function offline(stage){
  const db=new DatabaseSync(databaseFile(project))
  try{
    if(stage==='initial'){
      const initial=audit(db)
      save('offline baseline',initial)
      assert.deepEqual(initial.mismatches,[])
      featuredIds=db.prepare("SELECT p.id FROM ec_homepages h JOIN revisions r ON r.id=h.live_revision_id JOIN json_each(r.data,'$._references.featured') j JOIN ec_products p ON p.translation_group=j.value WHERE h.slug='home' ORDER BY j.key").all().map(x=>x.id)
      assert.equal(featuredIds.length,8)
      for(const sql of triggers)db.exec(sql)
    }else{
      for(const sql of triggers)db.exec('DROP TRIGGER IF EXISTS '+sql.split(' ')[2])
      const result=audit(db)
      save(stage,result)
      assert.equal(result.integrity,'ok')
      assert.equal(result.held,0)
      assert.equal(result.injected,0)
      return result.mismatches
    }
  }finally{db.close()}
}
async function online(fn){
  const server=await astro(project,'dev',port)
  try{
    const api=await session({origin})
    try{await seedMenus(api);await fn(api)}
    finally{await api('/auth/logout','POST',{}).catch(()=>{})}
  }finally{await server.close();await delay(2100)}
}
async function result(invoke){
  try{await invoke();return {status:200}}
  catch(error){
    if(!error.status)throw error
    return {status:error.status,code:error.message.match(/"code":"([^"]+)"/)?.[1]}
  }
}
async function expect(name,invoke,status,code){
  const reply=await result(invoke)
  save(name,reply)
  assert.equal(reply.status,status)
  if(code)assert.equal(reply.code,code)
}
const manifest=paths.products.find(row=>row.code==='70')
const oldCategory=paths.categories.find(row=>row.slug==='antidepressants')
async function publicRead(lang){
  const prefix=lang==='zh'?'':'/en'
  const fetchText=async path=>{
    const response=await fetch(origin+path)
    assert.equal(response.status,200,path+' '+response.status)
    return response.text()
  }
  const payload=html=>JSON.parse(html.match(/window\.ChiaWP=(.+?); const edition/s)[1])
  const [index,listing,api,detail,home,old,next]=await Promise.all([
    prefix+'/index.json',prefix+'/products/','/api/catalogue.json?lang='+lang+'&code=70',
    manifest[lang],prefix+'/',oldCategory[lang],prefix+'/products/errr/'
  ].map(fetchText))
  const find=rows=>rows.find(row=>row.code==='70')
  const record=find(JSON.parse(index))
  const card=find(payload(listing).catalog.items)
  for(const current of [find(JSON.parse(api)),find(payload(detail).catalog.items)]){
    for(const key of ['title','group','subgroup','code','wpId'])assert.equal(current[key],card[key])
  }
  assert.equal(record.title,card.title)
  assert.equal(payload(detail).page,'product')
  const tree=payload(listing).catalog.tree.find(c=>c.slug==='hydrogel-patches')
  return {title:card.title,categories:record.categories.map(c=>c.slug),group:card.group,subgroup:card.subgroup,
    detail:detail.match(/<div class="product-category">([^<]*)</)?.[1],
    explicitOrFallback:[...detail.matchAll(/<article data-code="([^"]+)"/g)].map(m=>m[1]),
    oldPage:old.includes('<article data-code="70"'),newPage:next.includes('<article data-code="70"'),
    parent:tree.parent,child:tree.title,featured:payload(home).catalog.featured,heading:payload(home).home.heading}
}
const capture=async phase=>{
  const pair=[await publicRead('zh'),await publicRead('en')]
  save(phase,pair)
  return pair
}
const items={},revs={},p='/content/products/',c='/content/product_categories/'
const extras=['product-233','product-234','product-235']
async function setup(api){
  for(const [collection,slug] of Object.entries(targets)){
    const item=(await api('/content/'+collection+'/'+slug)).item
    items[collection]='/content/'+collection+'/'+item.id
  }
  items.old=c+(await api(c+'antidepressants')).item.id
  items.next=c+(await api(c+'errr')).item.id
  items.parent=(await api(c+'nervous')).item.id
  items.related=[]
  for(const slug of extras)items.related.push((await api(p+slug)).item.id)
}
async function edit(api,collection,body){
  const path=items[collection]
  const original=await api(path)
  const changed=await api(path,'PUT',{_rev:original._rev,...body})
  assert.equal(changed.item.liveRevisionId,original.item.liveRevisionId)
  assert.ok(changed.item.draftRevisionId)
  revs[collection]=changed._rev
  return original._rev
}
const publish=(api,collection,rev=revs[collection])=>api(items[collection]+'/publish','POST',{_rev:rev})
const discard=(api,collection)=>api(items[collection]+'/discard-draft','POST',{_rev:revs[collection]})
const change=()=>({data:{title_zh:'D1-PRODUCT',title_en:'D1-PRODUCT-EN'},references:{categories:[items.next.split('/').at(-1)],related:items.related.slice(0,2)}})
let baseline
async function before(api){
  await setup(api)
  baseline=await capture('public baseline')
  for(const current of baseline){
    assert.ok(current.oldPage&&!current.newPage)
    assert.equal(current.featured.length,8)
    assert.deepEqual(current.categories,['nervous','antidepressants'])
  }
  if(mode==='parallel'){
    const original=await api(items.products)
    const raced=await Promise.all([
      result(()=>api(items.products,'PUT',{_rev:original._rev,...change()})),result(()=>api(items.next,'DELETE'))])
    save('concurrent reassignment and delete',raced)
    assert.equal(raced.filter(x=>x.status===200).length,1)
    if(raced[1].status===200){
      const dead=await result(()=>edit(api,'products',change()))
      save('deleted target remains unavailable',dead)
      assert.equal(dead.status,404)
      assert.equal(dead.code,'NOT_FOUND')
      await api(items.next+'/restore','POST',{})
      const restored=await api(items.next)
      assert.equal(restored.item.status,'draft')
      await expect('republish restored target',()=>api(items.next+'/publish','POST',{_rev:restored._rev}),200)
      await edit(api,'products',change())
    }
    revs.products=(await api(items.products))._rev
    await expect('draft protects reassignment target',()=>api(items.next,'DELETE'),409,'CATEGORY_IN_USE')
    const double=await Promise.all([result(()=>publish(api,'products')),result(()=>publish(api,'products'))])
    save('two simultaneous publications',double)
    assert.equal(double.filter(x=>x.status===200).length,1)
    for(const current of await capture('public after competing requests'))assert.deepEqual(current.categories,['errr'])
    return
  }
  if(mode==='post'){
    await edit(api,'products',{data:{title_zh:'D1-POST'}})
    await expect('post-promotion fault',()=>publish(api,'products'),500)
    return
  }
  if(mode==='publish'){
    const duplicate=change()
    duplicate.data.code='233'
    await edit(api,'products',duplicate)
    await expect('duplicate code and reassignment',()=>publish(api,'products'),409,'PRODUCT_CODE_TAKEN')
    assert.deepEqual(await capture('duplicate refused'),baseline)
    await expect('discard duplicate draft',()=>discard(api,'products'),200)
    assert.deepEqual(await capture('duplicate discarded'),baseline)
  }
  const stale=await edit(api,'products',change())
  await expect('old version refused',()=>publish(api,'products',stale),409)
  if(mode==='publish'){
    await edit(api,'product_categories',{data:{title_zh:'D1-CHILD',title_en:'D1-CHILD-EN'},references:{parent:[items.parent]}})
    await edit(api,'homepages',{data:{heading_zh:'D1-HOME',heading_en:'D1-HOME-EN'},references:{featured:featuredIds.toReversed()}})
  }
  assert.deepEqual(await capture('draft only'),baseline)
  for(const key of Object.keys(revs)){
    await expect(key+' publication fault',()=>publish(api,key),500)
    await expect(key+' discard while split',()=>discard(api,key),409,'REFERENCE_DIVERGED')
    await expect(key+' compare while split',()=>api(items[key]+'/compare'),409,'REFERENCE_DIVERGED')
  }
  await expect('old published-only target protected',()=>api(items.old,'DELETE'),409,'CATEGORY_IN_USE')
  await expect('draft target protected',()=>api(items.next,'DELETE'),409,'CATEGORY_IN_USE')
  await expect('further edit blocked',()=>edit(api,'products',change()),409,'REFERENCE_DIVERGED')
  assert.deepEqual(await capture('after failure and blocked discard'),baseline)
}
async function after(api){
  if(mode==='post'){
    const routes=['/index.json','/en/index.json',manifest.zh,manifest.en,'/products/','/en/products/','/api/catalogue.json?lang=zh&code=70']
    const statuses=await Promise.all(routes.map(async path=>(await fetch(origin+path)).status))
    save('incomplete snapshot unavailable',{routes,statuses})
    assert.ok(statuses.every(s=>s===503))
    await expect('write after incomplete recording',()=>edit(api,'products',change()),409,'REFERENCE_DIVERGED')
    return
  }
  assert.deepEqual(await capture('after restart'),baseline)
  for(const key of Object.keys(revs)){
    await expect(key+' discard after restart',()=>discard(api,key),409,'REFERENCE_DIVERGED')
    if(mode==='partial')await expect('partial edge retry refused',()=>publish(api,key),409,'REFERENCE_DIVERGED')
    else await expect(key+' reviewed retry',()=>publish(api,key),200)
  }
  if(mode==='partial')return
  const updated=await capture('after reviewed retry')
  for(const [index,current] of updated.entries()){
    assert.ok(!current.oldPage&&current.newPage)
    assert.deepEqual(current.categories,['errr'])
    assert.deepEqual(current.explicitOrFallback,['233','234'])
    assert.equal(current.parent,baseline[index].group)
    assert.equal(current.subgroup,index?'ererer':'errr')
    assert.deepEqual(current.featured,baseline[index].featured.toReversed())
    assert.match(current.title,/^D1-PRODUCT/)
    assert.match(current.heading,/^D1-HOME/)
  }
  await expect('released target may now be trashed',()=>api(items.old,'DELETE'),200)
}
offline('initial')
let first
try{await online(before)}
finally{first=offline('injection removed')}
if(mode==='publish')assert.deepEqual(first.map(d=>d.key),['categories','related','parent','featured'])
if(mode!=='parallel')await online(after)
const remaining=offline('final audit')
if(mode==='publish'||mode==='parallel')assert.deepEqual(remaining,[])
else assert.ok(remaining.length)
save('complete',{finished:new Date(),offlineRecoveryRequired:!!remaining.length})
