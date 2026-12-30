// Reproduce a second outcome at the same late failure point as d1-ref post:
// here *all* reference fields are supplied in the reviewed draft.
import assert from 'node:assert/strict'
import {run,status,hash} from './d1-independent.mjs'
assert.equal(process.argv[2],'candidate')
await run('supplement',async({serve,offline,log,read,origin})=>{
  let before,after,staged,topic,p
  const snapshot=async()=>{
    const out={}
    for(const [lang,prefix] of [['zh',''],['en','/en']]){
      const index=await read(prefix+'/index.json')
      const one=await read('/api/catalogue.json?lang='+lang+'&code=70')
      const entry=index.ok?(await index.json()).find(e=>e.code==='70'):null
      const card=one.ok?(await one.json())[0]:null
      const detail=entry?await read(entry.url):null
      const related=detail?.ok?[...(await detail.text()).matchAll(/<article data-code="([^"]+)"/g)].map(m=>m[1]):null
      out[lang]={index:index.status,api:one.status,detail:detail?.status,title:entry?.title,apiTitle:card?.title,
        categories:entry?.categories.map(e=>e.slug),related,id:card?.productId,version:card?.selectionVersion}
    }
    return out
  }
  offline(db=>db.exec("CREATE TRIGGER ind_record BEFORE UPDATE OF data ON revisions WHEN EXISTS (SELECT 1 FROM ec_products WHERE slug='product-70' AND title_zh='Independent-late' AND live_revision_id=OLD.id) BEGIN SELECT RAISE(ABORT,'Independent fault during revision completion'); END"),false)
  try {
    await serve(async api=>{
      const shipping=await api('/content/news_categories/shipping')
      topic='/content/news_categories/'+shipping.item.id
      const lock=await api(topic+'/lock','POST',{token:'own-tab'})
      assert.equal(lock.heldByCaller,true)
      const anon=async path=>(await read('/_emdash/api'+path,{method:'DELETE',headers:{origin,'X-EmDash-Request':'1'}})).status
      const anonymous=[await anon(topic+'/lock'),await anon(topic+'/schedule')]
      const wrong=(await api(topic+'/lock?token=other-tab','DELETE')).released
      const held=(await api(topic+'/lock')).heldByCaller
      const right=(await api(topic+'/lock?token=own-tab','DELETE')).released
      const free=!(await api(topic+'/lock')).holder
      const unchanged=hash(shipping.item)===hash((await api(topic)).item)
      log('shipping wrong tab, anonymous and holder',{anonymous,wrong,held,right,free,unchanged})
      assert.deepEqual(anonymous,[401,401])
      assert.ok(!wrong&&held&&right&&free&&unchanged)
      const news=[]
      for(const path of ['/news/page/2/','/news/page/2/?news_page=1']){
        const html=await (await read(path)).text()
        news.push({path,canonical:html.match(/rel="canonical"[^>]+/)?.[0],stories:[...html.matchAll(/class="nr-story" data-item="([^"]*)"/g)].map(m=>m[1])})
      }
      log('news route observation only',news)
      const product=await api('/content/products/product-70')
      p='/content/products/'+product.item.id
      const references={categories:[(await api('/content/product_categories/errr')).item.id],related:[(await api('/content/products/product-233')).item.id]}
      before=await snapshot()
      const draft=await api(p,'PUT',{_rev:product._rev,data:{code:'81',title_zh:'Independent-late',title_en:'Independent-late-en'},references})
      const conflict=await status(api,p+'/publish','POST',{_rev:draft._rev})
      const same=await snapshot()
      const check=(await api(p)).item
      const discard=await status(api,p+'/discard-draft','POST',{_rev:draft._rev})
      log('duplicate code plus both references',{before,conflict,publicUnchanged:hash(before)===hash(same),liveUnchanged:product.item.liveRevisionId===check.liveRevisionId,discard})
      assert.deepEqual(same,before)
      assert.equal(check.liveRevisionId,product.item.liveRevisionId)
      assert.deepEqual(conflict,[409,'PRODUCT_CODE_TAKEN'])
      assert.deepEqual(discard,[200])
      const reviewed=await api(p,'PUT',{_rev:(await api(p))._rev,data:{title_zh:'Independent-late',title_en:'Independent-late-en'},references})
      staged=reviewed.item.draftRevisionId
      const publish=await status(api,p+'/publish','POST',{_rev:reviewed._rev})
      const latest=await api(p)
      after=await snapshot()
      log('all references staged, merge of final revision failed',{publish,staged,live:latest.item.liveRevisionId,draft:latest.item.draftRevisionId,after})
      assert.deepEqual(publish,[500,'CONTENT_PUBLISH_ERROR'])
      assert.equal(latest.item.liveRevisionId,staged)
      assert.equal(latest.item.draftRevisionId,null)
      for(const v of Object.values(after)){
        if(v.index===503&&v.api===503)continue
        assert.match(v.title,/^Independent-late/)
        assert.equal(v.title,v.apiTitle)
        assert.deepEqual(v.categories,['errr'])
        assert.deepEqual(v.related,['233'])
      }
    })
  } finally {
    offline(db=>db.exec('DROP TRIGGER IF EXISTS ind_record'),false)
  }
  const measured=offline(db=>{
    const row=db.prepare("SELECT p.live_revision_id live, p.translation_group owner, r.data FROM ec_products p LEFT JOIN revisions r ON r.id=p.live_revision_id WHERE p.slug='product-70'").get()
    const staged=JSON.parse(row.data)?._references
    const links={}
    for(const field of ['categories','related']){
      links[field]=db.prepare("SELECT e.child_group FROM _emdash_content_references e JOIN _emdash_relations r ON r.id=e.relation_id WHERE r.slug=? AND e.parent_group=? ORDER BY e.sort_order,e.id").all('products_'+field,row.owner).map(r=>r.child_group)
    }
    return {live:row.live,staged,links}
  })
  log('offline reference comparison',measured)
  await serve(async api=>{
    const restarted=await snapshot()
    const compare=await status(api,p+'/compare')
    log('restart without retry',{restarted,compare})
    assert.deepEqual(restarted,after)
    assert.equal((await api(p)).item.liveRevisionId,staged)
  })
})
