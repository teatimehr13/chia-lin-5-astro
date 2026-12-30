// Mutate ONLY the category fixture of a new stopped test copy. No product edits.
import {DatabaseSync} from 'node:sqlite'
import {makeFour} from './four-lab.mjs'
import {databaseFile} from './d1-install.mjs'
import {astro} from './runtime.mjs'
import {out,save} from './d4-perf-build.mjs'
import {launch} from './d4-perf-browser.mjs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'

const port=4738,origin='http://localhost:'+port
const project=makeFour('tree',port)
const db=new DatabaseSync(databaseFile(project))
const result={id:project.id,start:new Date(),pages:[],checks:[],errors:[],complete:false}
try{
  db.exec("BEGIN EXCLUSIVE")
  const update=(sql,n)=>assert.equal(db.prepare(sql).run().changes,n)
  update("UPDATE ec_product_categories SET title_zh='同名',title_en='Same' WHERE slug IN ('nervous','digestive')",2)
  update("UPDATE ec_product_categories SET title_zh='同子',title_en='Shared' WHERE slug IN ('antidepressants','antidiarrheals','antiemetics')",3)
  update("UPDATE ec_product_categories SET parent=(SELECT parent FROM ec_product_categories WHERE slug='errr') WHERE slug='antidepressants'",1)
  update("UPDATE ec_product_categories SET title_en='' WHERE slug='errr'",1)
  update("UPDATE ec_news_categories SET title_zh='同訊',title_en='Same topic' WHERE slug IN ('shipping','guide')",2)
  db.exec('COMMIT')
}finally{db.close()}
let server,browser
try{
  result.build=await astro(project,'build')
  server=await astro(project,'preview',port)
  browser=await launch()
  result.chrome=browser.version()
  const visit=async(path,status=200)=>{
    const url=new URL(path,origin)
    assert.equal(url.origin,origin)
    const r=await fetch(url,{redirect:'error'}),html=await r.text()
    const payload=JSON.parse(html.match(/window\.ChiaWP=(.+?); const edition/s)[1])
    const canonical=html.match(/rel="canonical" href="([^"]+)"/)?.[1]?.replaceAll('&amp;','&')
    const codes=[...html.matchAll(/<article data-code="([^"]+)"/g)].map(m=>m[1])
    result.pages.push({path,status:r.status,canonical,codes})
    assert.equal(r.status,status,path)
    assert.ok(/name="robots"[^>]+noindex/.test(html))
    if(status===404){assert.equal(canonical,undefined);assert.deepEqual(codes,[])}
    return {canonical,codes,tree:payload.catalog.tree,title:html.match(/<title>([^<]+)<\/title>/)?.[1]}
  }
  for(const [lang,prefix,width] of [['zh','',1440],['en','/en',390]]){
    const list=prefix+'/products/',en=lang==='en'
    for(const key of ['shipping','guide']){
      const address=(en?'/en/latest-news/':'/news/')+'category/'+key+'/'
      const topic=await visit(address)
      assert.equal(topic.canonical,origin+address)
      assert.ok(topic.title.includes((en?'Same topic':'同訊')+' ('+key+')'))
    }
    const {tree}=await visit(list)
    const cat=slug=>tree.find(c=>c.slug===slug)
    const root=cat('nervous'),mid=cat('anti-inflammatory-enzymes'),leaf=cat('antidepressants')
    const sibling=cat('antidiarrheals'),other=cat('antiemetics')
    const old=(category,subgroup)=>list+'?'+new URLSearchParams(subgroup?{category,subgroup}:{category})
    for(const path of [old(root.title),old('digestive',leaf.title),old('nervous',sibling.slug),old('unknown'),old('nervous')+'&category=digestive'])await visit(path,404)
    for(const path of [old(root.slug,leaf.title),old(root.title,leaf.slug),old(mid.title,leaf.title),old(leaf.slug),leaf.url,leaf.url+'?category=digestive']){
      const item=await visit(path)
      assert.deepEqual(item.codes,['70'])
      assert.equal(item.canonical,origin+leaf.url)
    }
    assert.deepEqual((await visit(sibling.url)).codes,['138'])
    assert.deepEqual((await visit(other.url)).codes,['137'])
    assert.ok((await visit(mid.url)).codes.includes('70'))
    const ctx=await browser.newContext({baseURL:origin,viewport:{width,height:en?844:900},isMobile:en,deviceScaleFactor:en?2:1,reducedMotion:'reduce',serviceWorkers:'block'})
    await ctx.route('**/*',route=>route.request().method()==='GET'&&new URL(route.request().url()).origin===origin?route.continue():route.abort())
    const page=await ctx.newPage()
    page.on('pageerror',e=>result.errors.push(e.message))
    await page.addInitScript(()=>{
      document.addEventListener('DOMContentLoaded',()=>{
        window.initialPhoto=document.querySelector('#results article img')
      })
    })
    const ready=()=>page.waitForFunction(()=>window.ChiaCatalog&&document.querySelector('#query')?.oninput)
    const check=async(label,selected,peer,codes)=>{
      await ready()
      await page.evaluate(()=>document.fonts.ready)
      const row=await page.evaluate(()=>{
        const find=s=>document.querySelector(s)
        return {url:location.href,canonical:find('link[rel=canonical]').href,title:document.title,
          og:find('meta[property="og:url"]').content,robots:find('meta[name=robots]').content,
          alternate:Object.fromEntries([...document.querySelectorAll('link[hreflang]')].map(a=>[a.hreflang,a.href])),
          links:[...document.querySelectorAll('a[data-switch]:not([hidden])')].map(a=>a.href),
          group:find('#group').value,subgroup:find('#subgroup').value,option:find('#subgroup option:checked')?.textContent,
          codes:[...document.querySelectorAll('#results article')].map(a=>a.dataset.code),
          preserved:window.initialPhoto?.isConnected,overflow:document.documentElement.scrollWidth-innerWidth}
      })
      result.checks.push({lang,width,label,...row})
      assert.equal(row.canonical,origin+selected)
      assert.equal(row.og,row.canonical)
      assert.equal(row.alternate[en?'en':'zh-TW'],row.canonical)
      assert.equal(row.alternate[en?'zh-TW':'en'],peer?origin+peer:undefined)
      assert.equal(row.alternate['x-default'],row.alternate['zh-TW']||row.canonical)
      assert.deepEqual(row.links,peer?Array(3).fill(origin+peer):[])
      assert.match(row.robots,/noindex/)
      if(codes)assert.deepEqual(row.codes,codes)
      assert.equal(row.overflow,0)
      return row
    }
    await page.goto(list)
    assert.equal((await check('start',list,en?'/products/':'/en/products/')).preserved,true)
    const choose=async c=>{
      if(en)await page.locator(c.parentSlug?'#subgroup':'#group').selectOption(c.slug)
      else await page.locator('#categories [data-'+(c.parentSlug?'subgroup':'category')+'="'+c.slug+'"]').click()
    }
    await choose(root)
    await check('root',root.url,root.alternate)
    await choose(mid)
    const branch=await check('middle',mid.url,mid.alternate)
    assert.ok(branch.codes.includes('70'))
    await choose(leaf)
    const current=await check('leaf',leaf.url,leaf.alternate,['70'])
    assert.equal(current.group,root.slug)
    assert.equal(current.subgroup,leaf.slug)
    assert.ok(current.option.includes(mid.title)&&current.option.includes(leaf.slug))
    await page.locator('#results img').first().evaluate(i=>i.decode())
    await page.screenshot({path:resolve(out,'tree-'+lang+'.png'),scale:'css'})
    await page.reload()
    const restart=await check('reload',leaf.url,leaf.alternate,['70'])
    assert.equal(restart.preserved,true)
    assert.equal(restart.title,current.title)
    if(!en){
      await choose(cat('errr'))
      await check('missing peer',cat('errr').url,'',[])
      await page.reload()
      await ready()
      await choose(leaf)
      await check('peer restored',leaf.url,leaf.alternate,['70'])
    }
    await page.goto(current.links[0])
    await ready()
    assert.equal(await page.locator('#subgroup').inputValue(),leaf.slug)
    assert.deepEqual(await page.locator('#results article').evaluateAll(rows=>rows.map(r=>r.dataset.code)),['70'])
    await page.goto(list)
    await ready()
    await page.locator('#pages [data-pg="2"]').first().click()
    const opposite=en?'/products/':'/en/products/'
    const page2=await check('page 2',list+'?catalog_page=2',opposite+'?catalog_page=2')
    assert.deepEqual((await visit(page2.url)).codes,page2.codes)
    await page.locator('#query').fill('AC42570100')
    await check('query',list+'?q=AC42570100',opposite+'?q=AC42570100',['70'])
    await ctx.close()
  }
  assert.deepEqual(result.errors,[])
  result.complete=true
}finally{
  result.finish=new Date()
  save('tree',result)
  console.log(result.id,result.pages.length,result.checks.length,result.complete)
  await browser?.close()
  await server?.close()
}
