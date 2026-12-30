import assert from 'node:assert/strict'
import {run,status,hash} from './d1-independent.mjs'
import paths from '../src/site/paths.json' with {type:'json'}

await run('split',async({serve,offline,log,prior,read,json})=>{
  const snapshot=async label=>{
    const result={}
    for(const [lang,prefix] of [['zh',''],['en','/en']]){
      const list=await json(prefix+'/index.json')
      const product=list.find(x=>x.code==='70')
      const card=(await json('/api/catalogue.json?lang='+lang+'&code=70'))[0]
      assert.equal(product.title,card.title)
      const html=async path=>{
        const r=await read(path)
        assert.equal(r.status,200,path)
        return r.text()
      }
      const detail=await html(product.url)
      const live=JSON.parse(detail.match(/window\.ChiaWP=(.+?); const edition/s)[1]).catalog.items.find(x=>x.code==='70')
      for(const key of ['title','group','subgroup'])assert.equal(live[key],card[key],key)
      const old=await html(paths.categories.find(c=>c.slug==='antidepressants')[lang])
      const next=await html(prefix+'/products/errr/')
      result[lang]={count:list.length,index:hash(list),title:card.title,groups:product.categories.map(x=>x.slug),
        category:card.subgroup,old:old.includes('<article data-code="70"'),next:next.includes('<article data-code="70"'),
        related:[...detail.matchAll(/<article data-code="([^"]+)"/g)].map(r=>r[1])}
    }
    log(label,result)
    return result
  }
  const audit=db=>{
    const products=db.prepare("SELECT e.code,e.translation_group g,e.live_revision_id live,e.draft_revision_id draft,r.data FROM ec_products e LEFT JOIN revisions r ON r.id=e.live_revision_id AND r.entry_id=e.id AND r.collection='products' WHERE e.status='published' AND e.deleted_at IS NULL").all()
    const edges=db.prepare('SELECT e.child_group FROM _emdash_content_references e JOIN _emdash_relations r ON r.id=e.relation_id WHERE e.parent_group=? AND r.slug=? ORDER BY e.sort_order,e.id')
    const difference=[]
    for(const {code,g,data} of products)for(const field of ['categories','related']){
      const expected=JSON.parse(data)?._references?.[field]
      const actual=edges.all(g,'products_'+field).map(row=>row.child_group)
      if(JSON.stringify(expected)!==JSON.stringify(actual))difference.push({code,field,expected,actual})
    }
    const {live,draft}=products.find(x=>x.code==='70')
    return {count:products.length,live,draft,difference}
  }
  const start=offline(audit)
  assert.deepEqual(start.difference,[])
  log('ordered references before',start)
  let baseline,changed,stored,path,draft
  offline(db=>db.exec("CREATE TRIGGER ind_abort BEFORE UPDATE OF live_revision_id ON ec_products WHEN OLD.slug='product-70' AND NEW.title_zh='Independent-70' BEGIN SELECT RAISE(ABORT,'Independent test pointer'); END"),false)
  try {
    await serve(async api=>{
      const row=await api('/content/products/product-70')
      path='/content/products/'+row.item.id
      baseline=await snapshot('public before')
      const categories=[(await api('/content/product_categories/errr')).item.id]
      const related=[]
      for(const code of ['234','233'])related.push((await api('/content/products/product-'+code)).item.id)
      const put=await api(path,'PUT',{_rev:row._rev,data:{title_zh:'Independent-70',title_en:'Independent-en-70'},references:{categories,related}})
      stored=put._rev
      draft=put.item.draftRevisionId
      assert.deepEqual(await snapshot('public after saving draft'),baseline)
      const failed=await status(api,path+'/publish','POST',{_rev:stored})
      const saved=(await api(path)).item
      log('publish halted at live pointer',{failed,live:saved.liveRevisionId,draft:saved.draftRevisionId})
      assert.equal(failed[0],500)
      assert.equal(saved.liveRevisionId,start.live)
      assert.equal(saved.draftRevisionId,draft)
      changed=await snapshot('public after failure')
      if(prior)for(const key of ['zh','en']){
        assert.equal(changed[key].title,baseline[key].title)
        assert.deepEqual(changed[key].groups,['errr'])
      } else assert.deepEqual(changed,baseline)
    })
  } finally {
    offline(db=>db.exec('DROP TRIGGER IF EXISTS ind_abort'),false)
  }
  const drift=offline(audit)
  log('split after stop and trigger removal',drift)
  assert.deepEqual(drift.difference.map(r=>r.field),['categories','related'])
  assert.equal(drift.live,start.live)
  await serve(async api=>{
    assert.deepEqual(await snapshot('public after restart'),changed)
    const discard=await status(api,path+'/discard-draft','POST',{_rev:stored})
    const state=(await api(path)).item
    log('discard reviewed revision',{discard,live:state.liveRevisionId,draft:state.draftRevisionId})
    assert.equal(state.liveRevisionId,start.live)
    assert.equal(state.draftRevisionId,prior?null:draft)
    assert.deepEqual(discard,prior?[200]:[409,'REFERENCE_DIVERGED'])
    assert.deepEqual(await snapshot('public after discard request'),changed)
    if(prior)return
    // No fresh _rev is substituted after a failure or across a restart.
    const orphan=await status(api,path+'/publish','POST',{})
    const stale=await status(api,path+'/publish','POST',{_rev:'obsolete'})
    const actual=await status(api,path+'/publish','POST',{_rev:stored})
    const approved=(await api(path)).item
    log('missing, stale and original reviewed publication',{orphan,stale,actual,live:approved.liveRevisionId,draft:approved.draftRevisionId})
    assert.equal(orphan[0],428);assert.equal(stale[0],409);assert.equal(actual[0],200)
    assert.equal(approved.liveRevisionId,draft)
    const live=await snapshot('public after explicit retry')
    for(const key of ['zh','en']){
      assert.deepEqual(live[key].groups,['errr'])
      assert.deepEqual(live[key].related,['234','233'])
      assert.ok(live[key].title.startsWith('Independent')&&!live[key].old&&live[key].next)
    }
  })
  const end=offline(audit)
  log('ordered references at end',end)
  assert.deepEqual(end.difference,prior?drift.difference:[])
  assert.equal(end.draft,null)
})
