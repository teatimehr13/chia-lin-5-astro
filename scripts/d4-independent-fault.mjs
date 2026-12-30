import {run,outcome} from './d4-independent.mjs'
import {installD4} from './d4-model.mjs'
import assert from 'node:assert/strict'

const mode=process.argv[2]
assert.ok(['control','pointer','release'].includes(mode))
await run(mode,async({legacy,project,log,before,offline,serve,view,audit})=>{
  const afterCommit=mode==='release'
  const root='/content/products/'
  const marker="title_zh='Independent-zh'"
  const sql=afterCommit?"BEFORE DELETE ON chia_reference_write WHEN EXISTS(SELECT 1 FROM ec_products WHERE slug='product-70' AND "+marker+")":
    "BEFORE UPDATE OF live_revision_id ON ec_products WHEN OLD.slug='product-70' AND NEW."+marker
  let path,review,draft,prior,baseline,changed
  const published=state=>{
    for(const [lang,row] of Object.entries(state)){
      assert.ok(row.marked&&!row.old&&row.next)
      assert.deepEqual(row.groups,['errr'])
      assert.deepEqual(row.related,['234','233'])
      assert.notEqual(row.edition,baseline[lang].edition)
    }
  }
  offline(db=>db.exec("CREATE TRIGGER independent_stop "+sql+" BEGIN SELECT RAISE(ABORT,'independent isolated fault'); END"),false)
  log('fault',sql)
  try{
    await serve(async({api,request})=>{
      const item=await api(root+'product-70')
      prior=item._rev
      path=root+item.item.id
      assert.equal(item.item.liveRevisionId,before.product.live)
      baseline=await view('before draft')
      const target=async p=>(await api(p)).item[legacy?'id':'translationGroup']
      const categories=[await target('/content/product_categories/errr')]
      const related=[await target(root+'product-234'),await target(root+'product-233')]
      const titles={title_zh:'Independent-zh',title_en:'Independent-en'}
      const edit=await api(path,'PUT',{_rev:prior,...(legacy?{data:titles,references:{categories,related}}:{data:{...titles,categories,related}})})
      draft=edit.item.draftRevisionId
      review=edit._rev
      assert.ok(draft&&draft!==before.product.live)
      assert.deepEqual(await view('draft only'),baseline)
      const reply=outcome(await request(path+'/publish','POST',{_rev:review}))
      const {item:readback,_rev}=await api(path)
      log('publish and read back',{reply,reviewed:draft,live:readback.liveRevisionId,draft:readback.draftRevisionId,reviewStillCurrent:_rev===review})
      assert.equal(reply.status,500)
      assert.equal(readback.liveRevisionId,afterCommit?draft:before.product.live)
      assert.equal(readback.draftRevisionId,afterCommit?null:draft)
      changed=await view('after 500')
      if(afterCommit)published(changed)
      else assert.deepEqual(changed,baseline)
    })
  }finally{
    offline(db=>db.exec('DROP TRIGGER IF EXISTS independent_stop'),false)
  }
  const failed=audit('stopped after 500')
  assert.equal(failed.held,Number(afterCommit))
  if(legacy){
    assert.deepEqual(failed.mismatch,[['product-70','categories'],['product-70','related']])
    assert.throws(()=>installD4(project),/revision mismatch/)
    assert.deepEqual(audit('legacy migration refused'),failed)
  }else if(afterCommit){
    assert.throws(()=>installD4(project),/Previous writer needs review/)
    assert.deepEqual(audit('installation blocked by retained writer'),failed)
  }else assert.deepEqual(failed.product,{...before.product,draft})
  await serve(async({api,request,anonymous})=>{
    assert.deepEqual(await view('restarted'),changed)
    const current=await api(path)
    assert.equal(current.item.liveRevisionId,failed.product.live)
    assert.equal(current.item.draftRevisionId,failed.product.draft)
    const attempts=[]
    for(const [label,send,action,body] of [
      ['anonymous',anonymous,'publish',{_rev:review}],
      ['no version',request,'publish',{}],
      ['stale',request,'discard-draft',{_rev:prior}]]){
      const state=outcome(await send(path+'/'+action,'POST',body))
      attempts.push({label,...state})
      const now=await api(path)
      assert.equal(now._rev,current._rev)
      assert.equal(now.item.liveRevisionId,current.item.liveRevisionId)
      assert.equal(now.item.draftRevisionId,current.item.draftRevisionId)
    }
    log('denials after restart',attempts)
    assert.deepEqual(attempts.map(s=>s.status),[401,428,409])
    if(legacy){
      const reject=outcome(await request(path+'/discard-draft','POST',{_rev:review}))
      log('discard in split state',reject)
      assert.equal(reject.code,'REFERENCE_DIVERGED')
      assert.deepEqual(await view('after failed discard'),baseline)
      const retry=outcome(await request(path+'/publish','POST',{_rev:review}))
      log('explicit retry',retry)
      assert.equal(retry.status,200)
    }else if(afterCommit){
      const next=await api(root+'product-81')
      const res=outcome(await request(root+next.item.id,'PUT',{_rev:next._rev,data:{title_zh:'Independent-denied'}}))
      const post=outcome(await request(path+'/publish','POST',{_rev:review}))
      log('unrelated edit and stale retry under retained writer',{res,post})
      assert.equal(res.code,'REFERENCE_BUSY')
      assert.equal(post.code,'REFERENCE_BUSY')
      assert.equal((await api(root+next.item.id))._rev,next._rev)
      assert.deepEqual(await view('after rejected follow-ups'),changed)
    }else{
      assert.equal(current._rev,review)
      const discard=outcome(await request(path+'/discard-draft','POST',{_rev:review}))
      log('discard exact version',discard)
      assert.equal(discard.status,200)
      const original=await api(path)
      assert.equal(original.item.liveRevisionId,before.product.live)
      assert.ok(!original.item.draftRevisionId)
      assert.deepEqual(await view('after discard'),baseline)
      const redo=await api(path,'PUT',{_rev:original._rev,data:current.item.data})
      assert.notEqual(redo.item.draftRevisionId,draft)
      draft=redo.item.draftRevisionId
      const pair=await Promise.all(['publish','publish'].map(async action=>outcome(await request(path+'/'+action,'POST',{_rev:redo._rev}))))
      log('same draft, concurrent publish',pair)
      assert.deepEqual(pair.map(s=>s.status).sort(),[200,409])
    }
    const final=await api(path)
    assert.equal(final.item.liveRevisionId,draft)
    assert.ok(!final.item.draftRevisionId)
    published(await view('new edition verified'))
  })
  const last=audit('last stop')
  assert.deepEqual(last.mismatch,[])
  assert.equal(last.product.live,draft)
  assert.equal(last.product.draft,null)
})
