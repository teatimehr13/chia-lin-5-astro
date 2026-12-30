import assert from 'node:assert/strict'
import {localBrowser} from './browser.mjs'
import {run,outcome} from './d4-independent.mjs'
await run('tree',async({origin,stem,log,serve,view,read,offline})=>{
  const categories=offline(db=>db.prepare("SELECT translation_group g,slug,parent,title_zh,title_en FROM ec_product_categories WHERE status='published' AND deleted_at IS NULL").all())
  const chain=leaf=>{
    const list=[leaf]
    while(JSON.parse(list.at(-1).parent).length){
      const row=categories.find(r=>r.g===JSON.parse(list.at(-1).parent)[0])
      assert.ok(row&&!list.includes(row))
      list.push(row)
    }
    return list
  }
  const levels=Object.values(Object.groupBy(categories,c=>chain(c).length)).map(v=>v.length)
  const leaf=categories.find(r=>r.slug==='errr')
  const family=chain(leaf)
  log('physical hierarchy',{levels,leafFirst:family.map(c=>c.slug)})
  assert.deepEqual(levels,[10,33,1])
  assert.deepEqual(family.map(r=>r.slug),['errr','anti-inflammatory-enzymes','nervous'])
  await serve(async({api,request})=>{
    const root='/content/products/'
    const p=await api(root+'product-70')
    const path=root+p.item.id
    const related=await Promise.all(['234','233'].map(async code=>(await api(root+'product-'+code)).item.translationGroup))
    const baseline=await view('before leaf')
    const saved=await api(path,'PUT',{_rev:p._rev,data:{title_zh:'Independent-zh',title_en:'Independent-en',categories:[leaf.g],related}})
    assert.deepEqual(await view('pending leaf'),baseline)
    const parent=await api('/content/product_categories/'+family[1].slug)
    const blocked=outcome(await request('/content/product_categories/'+parent.item.id+'/unpublish','POST',{_rev:parent._rev}))
    assert.equal(blocked.code,'CATEGORY_IN_USE')
    const live=await api(path+'/publish','POST',{_rev:saved._rev})
    assert.equal(live.item.liveRevisionId,saved.item.draftRevisionId)
    log('protected parent and approved leaf',{blocked,committed:live.item.liveRevisionId})
    const summary=await view('published leaf')
    const {browser,page}=await localBrowser(origin)
    page.setDefaultTimeout(35000)
    const errors=[]
    page.on('pageerror',err=>errors.push(err.name))
    try{
      for(const [lang,prefix,width] of [['zh','',1440],['en','/en',390]]){
        await page.setViewportSize({width,height:900})
        assert.deepEqual(summary[lang].related,['234','233'])
        assert.deepEqual(summary[lang].groups,['errr'])
        const terms=family.map(c=>c['title_'+lang])
        const listing=prefix+'/products/'
        const request=async pathname=>{
          const res=await read(pathname)
          assert.equal(res.status,200,pathname)
          const html=await res.text()
          const payload=JSON.parse(html.match(/window\.ChiaWP=(.+?); const edition/s)[1])
          const row=payload.catalog.items.find(item=>item.code==='70')
          for(const label of terms)assert.ok(row.groups.includes(label))
          return {row,rows:payload.catalog.tree,visible:html.includes('<article data-code="70"')}
        }
        const byLeaf=await request(listing+'errr/')
        assert.ok(byLeaf.visible)
        const levels=[]
        for(const cat of family){
          const meta=byLeaf.rows.find(c=>c.slug===cat.slug)
          const visible=(await request(meta.url+'?q=Independent-'+lang)).visible
          levels.push({slug:cat.slug,visible})
          assert.ok(visible,cat.slug)
        }
        const params=new URLSearchParams({category:terms[2],subgroup:terms[0]})
        const full=listing+'?'+params
        assert.ok((await request(full)).visible)
        log(lang+' SSR root, parent, leaf, query',{levels,query:true})
        const check=async label=>{
          await page.waitForFunction(()=>window.ChiaCatalog&&document.querySelector('#query').oninput)
          await page.locator('#results a[data-product="70"]').first().waitFor()
          const out=await page.evaluate(()=>({
            group:document.querySelector('#group').value,leaf:document.querySelector('#subgroup').value,
            label:document.querySelector('#subgroup option:checked')?.textContent,
            products:[...document.querySelectorAll('#results a[data-product]')].map(n=>n.dataset.product),
            alternate:new URL(document.querySelector('#mast a.lang').href).pathname,
            overflow:document.documentElement.scrollWidth-innerWidth
          }))
          log(lang+' '+label,{width,...out})
          assert.deepEqual(out.products,['70'])
          assert.deepEqual([out.group,out.leaf],[family[2].slug,leaf.slug])
          assert.ok(out.label.includes(terms[1])&&out.label.includes(terms[0]))
          assert.equal(out.alternate,(lang==='zh'?'/en':'')+'/products/errr/')
          assert.ok(out.overflow<=1)
        }
        await page.goto(listing+'errr/')
        await check('leaf after JS')
        await page.goto(full)
        await check('query after JS')
        await page.goto(listing)
        await page.waitForFunction(()=>window.ChiaCatalog&&document.querySelector('#query').oninput)
        if(width===1440){
          await page.locator('#categories [data-category="'+family[2].slug+'"]').click()
          await page.locator('#categories [data-subgroup="'+leaf.slug+'"]').click()
        }else{
          await page.locator('#group').selectOption(family[2].slug)
          await page.locator('#subgroup').selectOption(leaf.slug)
        }
        await check('selected from catalogue')
        await page.reload()
        await check('reloaded selection')
        await page.evaluate(()=>document.fonts.ready)
        await page.locator('#listing').screenshot({path:stem+'-'+lang+'.png',animations:'disabled'})
      }
      assert.deepEqual(errors,[])
      log('browser',{chrome:browser.version(),errors})
    }finally{await browser.close()}
  })
})
