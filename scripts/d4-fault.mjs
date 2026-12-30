// Faults only on stopped private copies. Compare HTTP, ordered row data and
// live/draft revision IDs. A retired write path is tested by making any
// attempt to use it fail, separately from aborting the new row statement.
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {writeFileSync,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {makeFour} from './four-lab.mjs'
import {astro,root} from './runtime.mjs'
import {databaseFile} from './d1-install.mjs'
import {session} from './local.mjs'
import paths from '../src/site/paths.json' with {type:'json'}

const mode=process.argv[2]??'publish'
const port={publish:4670,post:4671,partial:4672,parallel:4673}[mode]
assert.ok(Number.isInteger(port))
const origin='http://localhost:'+port
const project=makeFour('model',port)
const report={started:new Date(),mode,id:project.id,port,conversion:project.conversion,steps:[]}
assert.equal(report.conversion.after.ordered,319)
assert.deepEqual(report.conversion.after.pending,['article-2729'])
mkdirSync(root+'/evidence/4d',{recursive:true})
const save=(phase,result)=>{
  report.steps.push({phase,result})
  writeFileSync(root+'/evidence/4d/model-'+mode+'-'+project.id+'.json',JSON.stringify(report,null,2)+'\n')
  console.log(phase,JSON.stringify(result).slice(0,165))
}
const hash=value=>createHash('sha256').update(value).digest('hex')
const fields={products:['categories','related'],product_categories:['parent'],homepages:['featured']}
const targets={products:'product-70',product_categories:'hydrogel-patches',homepages:'home'}
const drafts={}
const blocks=['INSERT','DELETE','UPDATE'].map(op=>'CREATE TRIGGER lab_model_edge_'+op+' BEFORE '+op+" ON _emdash_content_references BEGIN SELECT RAISE(ABORT,'LAB retired edge path'); END")
blocks.push("CREATE TRIGGER lab_model_post BEFORE UPDATE OF data ON revisions WHEN "+
  Object.keys(targets).map(owner=>"EXISTS (SELECT 1 FROM ec_"+owner+" WHERE live_revision_id=OLD.id)").join(" OR ")+
  " BEGIN SELECT RAISE(ABORT,'LAB live supplement'); END")
const triggers=mode==='publish'?Object.entries(targets).map(([collection,slug])=>
  "CREATE TRIGGER lab_model_before_"+collection+" BEFORE UPDATE OF live_revision_id ON ec_"+collection+
  " WHEN OLD.slug='"+slug+"' BEGIN SELECT RAISE(ABORT,'LAB before live row'); END"):
  mode==='partial'?["CREATE TRIGGER lab_model_partial AFTER UPDATE OF categories ON ec_products WHEN OLD.slug='product-70' AND OLD.categories<>NEW.categories AND OLD.related<>NEW.related AND OLD.live_revision_id<>NEW.live_revision_id BEGIN SELECT RAISE(ABORT,'LAB after assignment, before commit'); END"]:[]
let featuredIds,newsBefore
function offline(stage){
  const db=new DatabaseSync(databaseFile(project))
  try{
    const initial=stage==='initial'
    if(initial){
      featuredIds=JSON.parse(db.prepare("SELECT featured FROM ec_homepages WHERE slug='home'").get().featured)
      assert.equal(featuredIds.length,8)
      for(const sql of [...blocks,...triggers])db.exec(sql)
      save('installed fault points',{blocks,triggers})
    }else{
      for(const sql of triggers)db.exec('DROP TRIGGER IF EXISTS '+sql.split(' ')[2])
      if(stage==='final'||stage==='error')for(const sql of blocks)db.exec('DROP TRIGGER IF EXISTS '+sql.split(' ')[2])
    }
    const news=hash(JSON.stringify(db.prepare("SELECT e.*,r.data FROM ec_news e JOIN revisions r ON r.id=e.draft_revision_id WHERE e.slug='article-2729'").get()))
    newsBefore??=news
    assert.equal(newsBefore,news)
    const totals={},mismatches=[],watch={}
    for(const [owner,keys] of Object.entries(fields)){
      const rows=db.prepare("SELECT e.*,r.data body,d.data pending FROM ec_"+owner+" e LEFT JOIN revisions r ON r.id=e.live_revision_id AND r.entry_id=e.id AND r.collection=? LEFT JOIN revisions d ON d.id=e.draft_revision_id AND d.entry_id=e.id AND d.collection=? WHERE e.status='published'").all(owner,owner)
      for(const row of rows){
        const revision=JSON.parse(row.body)
        const draft=JSON.parse(row.pending)
        assert.ok(revision&&!revision._references&&!draft?._references)
        for(const key of keys){
          totals[key]=(totals[key]??0)+1
          if(!Array.isArray(revision[key])||row[key]!==JSON.stringify(revision[key]))mismatches.push([row.slug,key])
        }
        if(row.slug===targets[owner]){
          const name=owner==='homepages'?'heading_zh':'title_zh'
          assert.equal(row[name],revision[name])
          watch[owner]={live:row.live_revision_id,draft:row.draft_revision_id,title:row[name],
            selection:Object.fromEntries(keys.map(key=>[key,revision[key]])),
            pending:draft&&Object.fromEntries(keys.map(key=>[key,draft[key]]))}
        }
      }
    }
    const audit={totals,mismatches,watch,news,
      integrity:db.prepare('PRAGMA integrity_check').get().integrity_check,
      held:db.prepare('SELECT count(*) n FROM chia_reference_write').get().n,
      edges:db.prepare('SELECT count(*) n FROM _emdash_content_references').get().n,
      relations:db.prepare('SELECT count(*) n FROM _emdash_relations').get().n,
      guards:db.prepare("SELECT count(*) n FROM sqlite_schema WHERE type='trigger' AND name LIKE 'lab_model_%'").get().n}
    save('offline '+stage,audit)
    assert.equal(audit.integrity,'ok')
    for(const key of ['held','edges','relations'])assert.equal(audit[key],0)
    assert.equal(audit.guards,initial?blocks.length+triggers.length:stage==='restart'?blocks.length:0)
    assert.deepEqual(mismatches,[])
    return watch
  }finally{db.close()}
}
async function online(fn){
  const server=await astro(project,'dev',port)
  try{
    const api=await session({origin})
    try{await fn(api)}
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
  return {indexSHA256:hash(index),title:card.title,categories:record.categories.map(c=>c.slug),group:card.group,subgroup:card.subgroup,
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
  drafts[collection]=changed.item.draftRevisionId
  for(const [key,val] of Object.entries(body.data))assert.deepEqual(changed.item.data[key],val)
  return original._rev
}
const publish=(api,collection,rev=revs[collection])=>api(items[collection]+'/publish','POST',{_rev:rev})
const discard=(api,collection)=>api(items[collection]+'/discard-draft','POST',{_rev:revs[collection]})
const change=()=>({data:{title_zh:'D4-PRODUCT',title_en:'D4-PRODUCT-EN',categories:[items.next.split('/').at(-1)],related:items.related.slice(0,2)}})
const updates=()=>({
  products:change(),
  product_categories:{data:{title_zh:'D4-CHILD',title_en:'D4-CHILD-EN',parent:[items.parent]}},
  homepages:{data:{heading_zh:'D4-HOME',heading_en:'D4-HOME-EN',featured:featuredIds.toReversed()}}
})
let baseline,published,prior
async function protect(api,includeOld=true){
  if(includeOld)await expect('old published-only target protected',()=>api(items.old,'DELETE'),409,'CATEGORY_IN_USE')
  await expect('new category protected',()=>api(items.next,'DELETE'),409,'CATEGORY_IN_USE')
  await expect('category unpublish blocked',async()=>api(items.next+'/unpublish','POST',{_rev:(await api(items.next))._rev}),409,'CATEGORY_IN_USE')
  await expect('related product protected',()=>api(p+items.related[0],'DELETE'),409,'PRODUCT_IN_USE')
  await expect('featured product protected',()=>api(p+featuredIds[0],'DELETE'),409,'PRODUCT_IN_USE')
}
async function verify(api,owners){
  const data={}
  for(const key of owners){
    const entry=await api(items[key])
    assert.equal(entry.item.liveRevisionId,drafts[key])
    assert.ok(!entry.item.draftRevisionId)
    for(const [field,val] of Object.entries(updates()[key].data))assert.deepEqual(entry.item.data[field],val)
    data[key]={draftCleared:true,live:entry.item.liveRevisionId}
  }
  save('approved revision became live',data)
  published=await capture('published')
  for(const [index,current] of published.entries()){
    assert.ok(!current.oldPage&&current.newPage)
    assert.deepEqual(current.categories,['errr'])
    assert.deepEqual(current.explicitOrFallback,['233','234'])
    assert.equal(current.subgroup,index?'ererer':'errr')
    assert.match(current.title,/^D4-PRODUCT/)
    if(owners.includes('product_categories')){
      assert.equal(current.parent,baseline[index].group)
      assert.match(current.child,/^D4-CHILD/)
    }
    if(owners.includes('homepages')){
      assert.deepEqual(current.featured,baseline[index].featured.toReversed())
      assert.match(current.heading,/^D4-HOME/)
    }
  }
  await protect(api,false)
}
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
    assert.deepEqual(raced.map(x=>x.status).sort(),[200,409])
    if(raced[1].status===200){
      await expect('deleted target unavailable',()=>edit(api,'products',change()),409,'REFERENCE_UNAVAILABLE')
      await api(items.next+'/restore','POST',{})
      const restored=await api(items.next)
      assert.equal(restored.item.status,'draft')
      await expect('republish restored target',()=>api(items.next+'/publish','POST',{_rev:restored._rev}),200)
      await edit(api,'products',change())
    }
    const staged=await api(items.products)
    revs.products=staged._rev
    drafts.products=staged.item.draftRevisionId
    await protect(api)
    const pair=await Promise.all([result(()=>publish(api,'products')),result(()=>publish(api,'products'))])
    save('two simultaneous publications',pair)
    assert.deepEqual(pair.map(x=>x.status).sort(),[200,409])
    await verify(api,['products'])
    return
  }
  if(mode==='post'){
    await edit(api,'products',{data:{title_zh:'D4-POST',title_en:'D4-POST-EN'}})
    await expect('title-only while supplemental write forbidden',()=>publish(api,'products'),200)
    const first=await capture('published title-only')
    for(const [i,current] of first.entries()){
      assert.equal(current.title,i?'D4-POST-EN':'D4-POST')
      for(const k of ['categories','group','subgroup','explicitOrFallback','oldPage','newPage','featured','parent'])assert.deepEqual(current[k],baseline[i][k])
    }
    for(const [key,body] of Object.entries(updates())){
      await edit(api,key,body)
      await expect(key+' while edge and supplement writes forbidden',()=>publish(api,key),200)
    }
    await verify(api,Object.keys(targets))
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
  prior=await edit(api,'products',change())
  await expect('old version refused',()=>publish(api,'products',prior),409)
  if(mode==='publish')for(const key of ['product_categories','homepages'])await edit(api,key,updates()[key])
  assert.deepEqual(await capture('only drafts'),baseline)
  for(const key of Object.keys(revs)){
    await expect(key+' publication fault',()=>publish(api,key),500)
    const state=await api(items[key])
    assert.equal(state._rev,revs[key])
    assert.equal(state.item.draftRevisionId,drafts[key])
    assert.equal(state.item.liveRevisionId,initial[key].live)
    await expect(key+' comparison still works',()=>api(items[key]+'/compare'),200)
  }
  await protect(api)
  assert.deepEqual(await capture('after failure'),baseline)
}
async function after(api){
  if(published){
    assert.deepEqual(await capture('after restart'),published)
    await protect(api,false)
    await expect('released target may be trashed',()=>api(items.old,'DELETE'),200)
    return
  }
  assert.deepEqual(await capture('after restart'),baseline)
  await protect(api)
  await expect('missing version rejected',()=>api(items.products+'/publish','POST',{}),428,'REVISION_REQUIRED')
  await expect('stale discard rejected',()=>api(items.products+'/discard-draft','POST',{_rev:prior}),409)
  await expect('stale publish rejected',()=>publish(api,'products',prior),409)
  for(const key of Object.keys(revs)){
    const row=await api(items[key])
    assert.equal(row._rev,revs[key])
    assert.equal(row.item.draftRevisionId,drafts[key])
    assert.equal(row.item.liveRevisionId,initial[key].live)
  }
  if(mode==='publish'){
    for(const key of Object.keys(revs)){
      await expect(key+' discard after restart',()=>discard(api,key),200)
      const entry=await api(items[key])
      assert.equal(entry.item.liveRevisionId,initial[key].live)
      assert.ok(!entry.item.draftRevisionId)
      for(const field of fields[key])assert.deepEqual(entry.item.data[field],initial[key].selection[field])
    }
    assert.deepEqual(await capture('after discard'),baseline)
    await expect('old target protected after discard',()=>api(items.old,'DELETE'),409,'CATEGORY_IN_USE')
    await expect('draft-only category released',()=>api(items.next,'DELETE'),200)
    await expect('deleted target cannot be selected',()=>edit(api,'products',change()),409,'REFERENCE_UNAVAILABLE')
    await api(items.next+'/restore','POST',{})
    const entry=await api(items.next)
    await expect('restore target to catalogue',()=>api(items.next+'/publish','POST',{_rev:entry._rev}),200)
    for(const [key,body] of Object.entries(updates()))await edit(api,key,body)
  }
  for(const key of Object.keys(revs))await expect(key+' reviewed publication',()=>publish(api,key),200)
  await verify(api,Object.keys(revs))
  await expect('released target may now be trashed',()=>api(items.old,'DELETE'),200)
}
let initial
try{
  initial=offline('initial')
  await online(before)
  const stopped=offline('restart')
  for(const key of Object.keys(revs)){
    if(!published){
      assert.equal(stopped[key].live,initial[key].live)
      assert.equal(stopped[key].draft,drafts[key])
      assert.deepEqual(stopped[key].selection,initial[key].selection)
    }else{
      assert.equal(stopped[key].live,drafts[key])
      assert.equal(stopped[key].draft,null)
    }
  }
  await online(after)
  const final=offline('final')
  for(const key of Object.keys(revs)){
    assert.equal(final[key].live,drafts[key])
    assert.equal(final[key].draft,null)
  }
  report.passed=true
  save('complete',{finished:new Date(),recoveredWithoutDataRepair:true})
}catch(error){
  offline('error')
  save('incomplete',{finished:new Date(),message:error.message.slice(0,350)})
  throw error
}

