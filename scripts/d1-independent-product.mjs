import assert from 'node:assert/strict'
import {run,status,hash} from './d1-independent.mjs'
import {localBrowser} from './browser.mjs'

await run('product',async({serve,log,prior,read,json,origin,stem})=>{
  const root='/content/products/'
  const index=async()=>hash([await json('/index.json'),await json('/en/index.json')])
  const visible=async()=> (await json('/index.json')).filter(x=>x.code==='70').map(x=>x.title)
  const select=async(lang='zh')=>{
    const data=await json('/api/catalogue.json?lang='+lang+'&code=70')
    assert.equal(data.length,1)
    const {code,wpId,productId,selectionVersion}=data[0]
    return {code,qty:4,wpId,...(prior?{}:{productId,selectionVersion})}
  }
  const preview=async item=>(await read('/api/inquiry/',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({nonce:'local',website:'',consent:true,lang:'zh',items:[item]})})).status
  let expected
  await serve(async api=>{
    const topic='/content/news_categories/'+(await api('/content/news_categories/shipping')).item.id
    const acquired=await api(topic+'/lock','POST',{})
    const unlock=await status(api,topic+'/lock'+(acquired.token?'?token='+encodeURIComponent(acquired.token):''),'DELETE')
    const held=!!(await api(topic+'/lock')).heldByCaller
    const schedule=await status(api,topic+'/schedule','POST',{_rev:(await api(topic))._rev,scheduledAt:new Date(Date.now()+86400000*2).toISOString()})
    const booked=!!(await api(topic)).item.scheduledAt
    const cancel=booked?await status(api,topic+'/schedule','DELETE'):null
    const stillBooked=!!(await api(topic)).item.scheduledAt
    const remove=await status(api,topic,'DELETE')
    log('shipping permissions',{acquired:acquired.heldByCaller,unlock,held,schedule,booked,cancel,stillBooked,remove})
    assert.equal(acquired.heldByCaller,true)
    assert.deepEqual(unlock,prior?[409,'TOPIC_IN_USE']:[200])
    assert.equal(held,prior)
    assert.equal(booked,prior)
    assert.equal(stillBooked,prior)
    assert.deepEqual(schedule,prior?[200]:[422,'MANUAL_REVIEW_REQUIRED'])
    assert.deepEqual(remove,[409,'TOPIC_IN_USE'])
    const path=root+(await api(root+'product-81')).item.id
    const state=async()=>{
      const {item,_rev}=await api(path)
      const material=hash([item.slug,item.data,item.liveData,item.references])
      return {live:item.liveRevisionId,draft:item.draftRevisionId,material,rev:hash(_rev),published:await index()}
    }
    for(const name of ['discard-draft','publish']){
      const initial=await state()
      let rev=(await api(path))._rev
      const change=async n=>{
        const result=await api(path,'PUT',{_rev:rev,data:{title_zh:'Independent-'+name+'-'+n}})
        return rev=result._rev
      }
      const reviewed=await change(1)
      await change(2)
      const current=await change(3)
      const submitted=await state()
      assert.deepEqual(initial.published,submitted.published)
      const stale=await status(api,path+'/'+name,'POST',{_rev:reviewed})
      const save=await status(api,path,'PUT',{_rev:reviewed,data:{title_zh:'Lost'}})
      assert.deepEqual(await state(),submitted)
      const missing=await status(api,path+'/'+name,'POST',name==='publish'?{locale:'zh-TW'}:undefined)
      const after=await state()
      log('third revision '+name,{initial,submitted,stale,save,missing,after})
      assert.equal(save[0],409)
      assert.equal(stale[0],409)
      assert.deepEqual(missing,prior?[200]:[428,'REVISION_REQUIRED'])
      if(!prior){
        assert.deepEqual(after,submitted)
        const confirm=await status(api,path+'/'+name,'POST',{_rev:current})
        assert.equal(confirm[0],200)
      }
      const final=await state()
      assert.equal(final.draft,null)
      assert.equal(final.live,name==='publish'?submitted.draft:initial.live)
      assert.equal(final.published===initial.published,name!=='publish')
      log('final '+name+' '+(prior?'without version':'reviewed'),final)
    }
    const original=await select()
    const p=root+(await api(root+'product-70')).item.id
    const duplicate=await api(p+'/duplicate','POST',{})
    const q=root+(duplicate.item??duplicate).id
    const review=async(path,action)=>status(api,path+'/'+action,'POST',{_rev:(await api(path))._rev})
    await api(q,'PUT',{_rev:(await api(q))._rev,slug:'independent-substitute',data:{title_zh:'Independent-Replacement',title_en:'Independent-Replacement-EN'}})
    const client=await localBrowser(origin)
    const {page}=client
    try {
      const warning=page.locator('#iq-unavailable')
      const result=async()=>{
        await page.locator('#request [type=submit]:enabled').waitFor()
        return {qty:await page.locator('#iq-rows [data-qty]').evaluateAll(xs=>xs.map(x=>x.value)),
          substitute:(await page.locator('#iq-rows').innerText()).includes('Independent-Replacement'),
          warning:await warning.isVisible(),query:new URL(page.url()).search}
      }
      const params=new URLSearchParams({items:'70',item_qty:'4'})
      if(!prior){
        params.set('item_ids',original.productId)
        params.set('item_versions',original.selectionVersion)
      }
      await page.goto('/contact/?'+params)
      const before=await result()
      log('original selection',{chrome:client.browser.version(),original,before})
      assert.deepEqual(before,{qty:['4'],substitute:false,warning:false,query:''})
      assert.equal(await preview(original),200)
      const simultaneous=await review(q,'publish')
      const titles=await visible()
      const existing=await preview(original)
      log('duplicate code while original published',{simultaneous,titles,existing})
      assert.equal(simultaneous[0],prior?200:409)
      assert.equal(titles.length,prior?2:1)
      assert.equal(existing,prior?422:200)
      if(prior)assert.equal((await review(q,'unpublish'))[0],200)
      assert.equal(await preview(original),200)
      assert.deepEqual(await review(p,'unpublish'),[200])
      assert.equal(await preview(original),422)
      assert.deepEqual(await review(q,'publish'),[200])
      await page.reload()
      const after=await result()
      const current=await select()
      await page.locator('#iq-items').screenshot({path:stem+'.png',animations:'disabled'})
      const old=await preview(original),fresh=await preview(current)
      log('reassigned and reloaded',{after,current,old,fresh})
      assert.deepEqual(after,{qty:prior?['4']:[],substitute:prior,warning:!prior,query:''})
      assert.equal(old,422)
      assert.equal(fresh,200)
      if(!prior){
        assert.notEqual(current.productId,original.productId)
        assert.equal(await preview({...original,wpId:current.wpId}),422)
        await page.goto('/contact/?items=70&item_qty=4')
        const legacy=await result()
        log('legacy selection after reassignment',legacy)
        assert.equal(legacy.warning,true)
        assert.deepEqual(legacy.qty,[])
      }
      expected={current,index:await index()}
    }finally{await client.browser.close()}
  })
  await serve(async()=>{
    const current=await select()
    const actual={current,index:await index()}
    log('after restart',actual)
    assert.deepEqual(actual,expected)
  })
})
