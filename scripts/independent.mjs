import { chromium } from 'playwright'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { parseFragment } from 'parse5'
import { strict as assert } from 'node:assert'
const old='http://127.0.0.1:53570', site='http://localhost:4601'
const root=new URL('../',import.meta.url)
const read=name=>JSON.parse(readFileSync(new URL(name,root),'utf8'))
const stamp=()=>new Date().toLocaleString('sv-SE',{timeZone:'Asia/Taipei'})
const out=new URL('evidence/independent/',root)
mkdirSync(out,{recursive:true})
const write=(name,obj)=>writeFileSync(new URL(name+'.json',out),JSON.stringify(obj,null,2)+'\n')
const routes=read('src/site/paths.json')
const products=read('fixtures/full/products.json'), categories=read('fixtures/full/categories.json'), {records}=read('fixtures/site/records.json')
const norm=s=>String(s||'').replace(/\s+/g,'')
function plain(html) {
  function flatten(node) { return node.value??(node.childNodes??[]).map(flatten).join(' ') }
  return norm(flatten(parseFragment(html)))
}
const other=lang=>lang==='zh'?'en':'zh'
async function audit() {
  const result={start:stamp(),zone:'Asia/Taipei',files:{},rows:[],failed:[]}
  const queue=[]
  for (const [type,list] of Object.entries(routes)) {
    result.files[type]=list.length
    for(const entry of list) for(const lang of ['zh','en']) queue.push({type,entry,lang})
  }
  assert.deepEqual([products.length,categories.length,records.news.length],[175,43,6])
  assert.equal(new Set(queue.map(({entry,lang})=>decodeURIComponent(entry[lang]))).size,448)
  async function one({type,entry,lang}) {
    const path=entry[lang], row={type,lang,path,errors:[]}
    const check=(ok,label)=>{ if(!ok)row.errors.push(label) }
    try {
      const u=new URL(path,site)
      assert.equal(u.origin,site)
      assert.match(u.pathname,/^\/(?:en\/)?(?:drug\/|products\/|news-sample-|sample-delivery-|%)/i)
      const res=await fetch(u,{redirect:'manual',signal:AbortSignal.timeout(16000)})
      row.status=res.status
      check(res.status===200,'status')
      const html=await res.text()
      const langUrl=html.match(/<a class="lang"[^>]*href="([^"]+)"/)?.[1]
      check(decodeURIComponent(langUrl??'')===decodeURIComponent(entry[other(lang)]),'alternate')
      check(/<html lang="/.test(html)&&html.includes('<html lang="'+(lang==='zh'?'zh-TW':'en')+'"'),'lang')
      check(/<meta [^>]*noindex/.test(html),'noindex')
      const text=plain(html.split('<main id="'+({products:'product',categories:'listing',stories:'newsroom'})[type]+'"')[1]?.split('</main>')[0]||'')
      if(type==='products') {
        const data=products.find(p=>p.slug===entry.slug).data
        check(data.code===entry.code,'code')
        for (const f of ['title','ingredient','description','indication','dosage','specification','notes']) {
          const value=norm(data[f+'_'+lang])
          if(value)check(text.includes(value),f)
        }
        check(text.includes(norm(entry.nhi[lang])),'NHI')
        check(html.includes('data-code="'+entry.code+'"'),'product code')
      } else if (type==='stories') {
        const article=records.news.find(s=>s.data.original_id_zh==entry.id).data
        check(text.includes(norm(article['title_'+lang])),'title')
        for (const block of article['body_'+lang])for(const child of block.children)check(text.includes(norm(child.text)),'body')
      } else {
        const name=categories.find(c=>c.slug===entry.slug).data['title_'+lang]
        const expected=products.filter(p=>p.references.categories.some(slug=>slug===entry.slug||categories.find(c=>c.slug===slug)?.references.parent.includes(entry.slug)))
        const actual=Number(html.match(/id="count"[^>]*>[^\d<]*(\d+)/)?.[1])
        check(plain(html.match(/id="group-title">([^<]*)/)?.[1]||'')===norm(name),'category')
        check(expected.length===actual,'count '+actual+'/'+expected.length)
        row.products=actual
      }
    } catch(e) { row.errors.push(e.message.slice(0,120)) }
    result.rows.push(row)
    if(row.errors.length){result.failed.push(row);console.log(type,lang,entry.id,row.errors)}
    if(result.rows.length%50===0) {console.log(result.rows.length,stamp());write('routes',result)}
  }
  const worker=async()=>{while(queue.length) await one(queue.shift())}
  await Promise.all([worker(),worker()])
  result.end=stamp()
  write('routes',result)
  console.log(result.rows.length,'failures',result.failed.length)
  if(result.failed.length)process.exitCode=1
}
if(process.argv[2]==='routes') await audit()

async function compareSources(){
  const wp=read('.local/wp-ref/public.json')
  const details={start:stamp(),zone:'Asia/Taipei',counts:{},checks:0,failed:[]}
  const same=(value,expected,name,lang,id)=>{
    details.checks++
    if(norm(value)!==norm(expected))details.failed.push({name,lang,id})
  }
  const live=await fetch(old+'/products/',{redirect:'error'})
  assert.equal(live.status,200)
  const source=JSON.parse((await live.text()).match(/window\.ChiaWP\s*=\s*(\{.*?\})\s*;/s)[1])
  details.counts.liveZh=source.catalog.items.length
  for(const key of ['products','categories','posts']){
    details.counts[key]=wp[key].length
    for(const item of wp[key]){
      const {lang,id}=item
      const path=routes[key==='posts'?'stories':key].find(r=>r[lang==='zh'?'id':'enId']===id)
      same(decodeURIComponent(path[lang]),item.path,'path',lang,id)
      same(path[lang==='zh'?'enId':'id'],item.translationId,'translation',lang,id)
      if(key==='products'){
        const row=products.find(p=>p.slug===path.slug)
        const snapshot=source.catalog.items.find(i=>i.wpId===id)
        same(row.data.code,item.code,'code',lang,id)
        same(row.data['title_'+lang],item.title,'title',lang,id)
        same(path.nhi[lang],item.meta.nhi_code,'nhi_code',lang,id)
        same(row.data.gallery.length,item.images.length,'images',lang,id)
        if(lang==='zh'){
          same(snapshot.code,item.code,'live.code',lang,id)
          same(snapshot.title,item.title,'live.title',lang,id)
          same(snapshot.fields.nhi_code,path.nhi[lang],'live.nhi_code',lang,id)
        }
        for(const field of ['specification','ingredient','indication','dosage','notes']){
          same(row.data[field+'_'+lang],item.meta[field],field,lang,id)
          if(lang==='zh')same(row.data[field+'_zh'],snapshot.fields[field],'live.'+field,lang,id)
        }
      } else if(key==='categories'){
        const cat=categories.find(c=>c.slug===path.slug)
        same(cat.data['title_'+lang],plain(item.name),'category name',lang,id)
        const parent=routes.categories.find(c=>c.slug===cat.references.parent[0])
        same(parent?.[lang==='zh'?'id':'enId']||0,item.parent,'parent',lang,id)
      } else {
        const row=records.news.find(a=>a.data['original_id_'+lang]===id)
        same(row.data['title_'+lang],item.title,'article title',lang,id)
        const body=row.data['body_'+lang].flatMap(b=>b.children.map(c=>c.text)).join('')
        same(body,plain(item.content),'article body',lang,id)
      }
    }
  }
  details.end=stamp()
  write('sources',details)
  console.log(details.checks,details.counts,details.failed.length,details.failed.slice(0,8))
  if(details.failed.length)process.exitCode=1
}
if(process.argv[2]==='sources') await compareSources()

async function browserRun(mode){
  const b=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--no-first-run']})
  const report={start:stamp(),zone:'Asia/Taipei',chrome:b.version(),mode,checks:[],captures:[],errors:[],blocked:[],post:[]}
  const check=async(name,test)=>{
    try {const info=await test();report.checks.push({name,ok:true,info});console.log(name,'OK')}
    catch(e){const err=e.message.slice(0,350);report.checks.push({name,ok:false,err});console.log(name,err)}
    write(mode,report)
  }
  async function screen(width){
    const h=width===1440?960:844
    const ctx=await b.newContext({viewport:{width,height:h},locale:'zh-TW',timezoneId:'Asia/Taipei',serviceWorkers:'block',reducedMotion:'reduce',isMobile:width<768,hasTouch:width<768})
    const p=await ctx.newPage()
    p.setDefaultTimeout(4500)
    p.setDefaultNavigationTimeout(13500)
    await ctx.route('**/*',route=>{
      const req=route.request(),u=new URL(req.url())
      if(['data:','blob:'].includes(u.protocol))return route.continue()
      if((u.origin===site||u.origin===old)&&req.method()==='GET'&&!/^\/(?:wp-admin|wp-login|wp-json|_emdash(?!\/api\/media\/file\/))/.test(u.pathname))return route.continue()
      if(req.method()==='POST'&&u.href===site+'/api/inquiry/'){
        const data=req.postDataJSON()
        if(Object.keys(data).sort().join()==='consent,items,lang,nonce,website'&&data.consent===true&&data.nonce==='local'&&data.website===''&&['en','zh'].includes(data.lang)&&data.items.every(i=>Object.keys(i).sort().join()==='code,qty,wpId'&&/^\d+$/.test(i.code)&&Number.isInteger(i.qty)&&Number.isInteger(i.wpId))){
          report.post.push(data)
          return route.continue()
        }
      }
      report.blocked.push({method:req.method(),origin:u.origin,path:u.pathname})
      return route.abort()
    })
    p.on('pageerror',e=>report.errors.push({url:p.url(),message:e.message.slice(0,120)}))
    p.on('response',r=>{if(r.status()>=400&&!r.url().includes('gone-test'))report.errors.push({url:r.url(),status:r.status()})})
    const el=s=>p.locator(s), click=async s=>el(s).first().click()
    async function ready(){
      await p.waitForLoadState('load')
      await p.evaluate(()=>document.fonts.ready)
    }
    async function open(path,origin=site,status=200){
      const res=await p.goto(origin+path,{waitUntil:'domcontentloaded'})
      assert.equal(res.status(),status)
      await ready()
    }
    const capture=async(name,target)=>{
      if(target)await el(target).first().evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}))
      await p.waitForTimeout(250)
      const meta=await p.evaluate(()=>({
        height:document.body.scrollHeight,overflow:document.documentElement.scrollWidth-innerWidth,
        broken:[...document.images].filter(i=>i.complete&&i.currentSrc&&!i.naturalWidth&&i.getClientRects().length).map(i=>i.currentSrc),
        headline:[...document.querySelectorAll('h1')].filter(e=>e.getClientRects().length).map(e=>e.innerText),
        blocks:[...document.querySelectorAll('#mast,main>section,main:not([hidden]),footer')].map(e=>{
          const r=e.getBoundingClientRect()
          return [e.id||e.tagName,Math.round(r.width),Math.round(r.height),getComputedStyle(e).backgroundColor]
        })
      }))
      const file=name+'-'+width+'.jpg'
      await p.screenshot({path:new URL(file,out).pathname.replace(/^\/([a-z]:)/i,'$1'),type:'jpeg',quality:82,animations:'disabled'})
      report.captures.push({file,url:p.url(),...meta})
      if(p.url().startsWith(site)){assert.ok(meta.overflow<=1,'overflow '+meta.overflow);assert.deepEqual(meta.broken,[])}
      return meta
    }
    const switchTo=async path=>{
      if(width<768){await click('#hamburger');await el('#mobile').waitFor();await click('#mobile>a:last-of-type')}
      else await click('#mast .lang')
      await ready()
      assert.equal(decodeURIComponent(new URL(p.url()).pathname),decodeURIComponent(path))
    }
    if(mode==='view'){
      for(const [source,origin] of [['wp',old],['astro',site]]){
        await check(source+' #news '+width,async()=>{
          await open('/#news',origin)
          await capture(source+'-news','#news')
          await p.evaluate(()=>scrollTo({top:0,behavior:'instant'}))
          await capture(source+'-home')
          return {headline:await el('h1').first().innerText(),news:await el('#news').innerText()}
        })
      }
      for(const [name,path] of [['catalog','/products/'],['detail',routes.products[0].zh],['news-list','/news/'],['contact','/contact/']]){
        for(const [source,origin] of [['wp',old],['astro',site]]){
          await check(source+' '+name+' '+width,async()=>{
            await open(path,origin)
            await capture(source+'-'+name)
          })
        }
      }
      for(const [name,path] of [['home','/en/'],['catalog','/en/products/'],['detail',routes.products[0].en],['news-list','/en/latest-news/'],['contact','/en/contact-us/']]){
        await check('en '+name+' '+width,async()=>{await open(path);await capture('en-'+name)})
      }
    }
    if(mode==='flows') await flows({p,el,click,ready,open,capture,switchTo,width,check,report})
    if(mode==='aliases'){
      await check('中英聯絡與未分類網址 '+width,async()=>{
        const info=[]
        for(const [path,page] of [['/contact','inquiry'],['/en/contact-us','inquiry'],['/category/uncategorized/','news'],['/en/category/uncategorized-en/','news']]){
          await open(path)
          assert.equal(await p.evaluate(()=>ChiaWP.page),page)
          assert.equal(await el('main:visible').count(),1)
          assert.equal(await el('h1:visible').count(),1)
          assert.equal(await el(page==='inquiry'?'#inquiry:visible':'#newsroom:visible').count(),1)
          info.push({path,page,resolved:new URL(p.url()).pathname})
        }
        return info
      })
      await check('中文標題與相關卡 '+width,async()=>{
        await open(routes.products[0].zh)
        assert.equal(await el('h1 .term').first().innerText(),'Vitamin C')
        await capture('fixed-zh-title')
        await capture('fixed-zh-related','.related')
        assert.equal(await el('.related [data-pick]').count(),4)
      })
    }
    if(mode==='recheck'){
      await check('英文詳情欄距 '+width,async()=>{
        const readings=[]
        for(const code of ['233','244']){
          await open(routes.products.find(row=>row.code===code).en)
          for(const target of ['.product-specs','.product-info']){
            if(code==='233'&&target==='.product-specs'||code==='244'&&target==='.product-info')await capture('fixed-'+code,target)
            const rows=await el(target+' dt').evaluateAll(labels=>labels.map(dt=>{
              const dd=dt.nextElementSibling
              const range=document.createRange()
              range.selectNodeContents(dt)
              const a=range.getBoundingClientRect(),b=dd.getBoundingClientRect()
              return {key:dt.innerText,gapX:Math.round(b.left-a.right),gapY:Math.round(b.top-a.bottom)}
            }))
            readings.push(...rows)
          }
        }
        await capture('fixed-related','.related')
        const peer=await el('.related a[data-product]').first().getAttribute('data-product')
        await click('.related [data-pick]')
        await el('#carry').waitFor()
        await click('#carry')
        assert.ok((await el('#panel').innerText()).includes(peer))
        assert.ok(readings.every(row=>Math.max(row.gapX,row.gapY)>0),JSON.stringify(readings))
        return readings
      })
      await check('英文雙字品牌 '+width,async()=>{
        await open('/en/products/nervous-system-drugs/antidepressants/')
        await capture('fixed-brand')
        assert.equal(await el('#results .maker').first().innerText(),'Chia Lin')
      })
    }
    await ctx.close()
  }
  try{await Promise.all([screen(1440),screen(390)]);if(mode==='recheck')await screen(320)}
  finally{
    await b.close()
    report.end=stamp()
    write(mode,report)
    if(report.checks.some(c=>!c.ok)||report.errors.length)process.exitCode=1
  }
}
if(['view','flows','recheck','aliases'].includes(process.argv[2])) await browserRun(process.argv[2])

async function flows({p,el,click,ready,open,capture,switchTo,width,check,report}){
  const test=(name,fn)=>check(width+' '+name,fn)
  const mobile=width<768
  const card=code=>'#results a[data-product="'+code+'"]'
  const newPage=async selector=>{await click(selector);await ready()}
  const data=async()=>p.evaluate(()=>({page:ChiaWP.page,lang:ChiaWP.lang,code:ChiaWP.code}))
  const gallery=routes.products.find(r=>r.code==='244')
  await test('首頁選單、搜尋、語言',async()=>{
    await open('/')
    assert.deepEqual(await p.evaluate(()=>[ChiaCatalog.items.length,ChiaWP.catalog.tree.length,ChiaWP.home.slides.length,ChiaWP.home.featured.length]),[175,43,5,8])
    if(mobile){await click('#hamburger');await el('#mobile').waitFor();await click('#mobile [href="#news"]')}
    else {await el('#browse').hover();await el('#mega').waitFor();assert.ok(await el('#catalogLinks>a').count()>0);await p.keyboard.press('Escape')}
    await click('#mast [data-search]')
    await el('dialog input').fill('ＡＣ５５５６３１００')
    assert.ok(await el('dialog .results a').count()>=1)
    await click('dialog #close')
    await switchTo('/en/')
    assert.equal(norm(await el('h1').first().innerText()),norm(records.homepages[0].data.heading_en))
    await switchTo('/')
    return data()
  })
  await test('分頁、排序、清除及返回',async()=>{
    await open('/products/')
    await el('#order').selectOption('brand')
    await click('#pages [data-pg="2"]')
    const before=await el('#results a.inspect').first().getAttribute('data-product')
    await newPage(card(before))
    assert.equal((await data()).code,before)
    await newPage('#product [data-return]')
    assert.equal(await el('#order').inputValue(),'brand')
    assert.equal(await el('#pages [aria-current]').innerText(),'2')
    assert.equal(await el('#results a.inspect').first().getAttribute('data-product'),before)
    await el('#query').fill('no-such-drug-qa')
    assert.equal(await el('#results article').count(),0)
    await click('#results [data-reset]')
    assert.equal(await el('#results article').count(),12)
    return {before}
  })
  await test('雙層分類切換語言',async()=>{
    const child=categories.find(c=>c.slug==='antidepressants'),parent=categories.find(c=>c.slug===child.references.parent[0])
    const row=routes.categories.find(r=>r.slug===child.slug)
    await open('/products/')
    if(mobile){await el('#group').selectOption(parent.slug);await el('#subgroup').selectOption(child.slug)}
    else {await click('#categories [data-category="'+parent.slug+'"]');await click('#categories [data-subgroup="'+child.slug+'"]')}
    const before=await el('#results article').count()
    assert.equal(await el('#group-title').innerText(),child.data.title_zh)
    await switchTo(row.en)
    assert.equal(await el('#group-title').innerText(),child.data.title_en)
    assert.equal(await el('#results article').count(),before)
    await capture('en-subcategory')
    await switchTo(row.zh)
    return {group:parent.data.title_zh,child:child.data.title_zh,before}
  })
  await test('相簿放大、跨語商品與相關品項',async()=>{
    await open(gallery.zh)
    await click('.product-album [data-slide="1"]')
    assert.equal(await el('.product-album [data-photo="1"]').getAttribute('aria-pressed'),'true')
    await click('.photo-open')
    await el('#product-zoom').waitFor()
    await p.keyboard.press('ArrowLeft')
    assert.equal(await el('.product-album [data-photo="0"]').getAttribute('aria-pressed'),'true')
    await p.keyboard.press('Escape')
    await switchTo(gallery.en)
    assert.equal((await data()).code,gallery.code)
    await capture('en-product-data','.product-info')
    await capture('en-related','.related')
    const peer=await el('.related a[data-product]').first().getAttribute('data-product')
    await newPage('.related a[data-product]')
    assert.equal((await data()).code,peer)
    return {code:gallery.code,peer}
  })
  await test('跨語詢價及個資',async()=>{
    await open('/products/')
    await el('#query').fill(products.find(p=>p.data.code==='81').data.title_zh)
    for(const key of ['81','230'])await click('#results article:has(a[data-product="'+key+'"]) [data-pick]')
    await click('#carry')
    await newPage('#panel [data-inquiry]')
    const qty=el('#iq-rows [data-qty]').first()
    await qty.fill('6')
    await qty.blur()
    await switchTo('/en/contact-us/')
    await p.reload()
    assert.equal(await qty.inputValue(),'6')
    assert.equal(await el('#iq-rows li').count(),2)
    const form='#request '
    await click(form+'[type="submit"]')
    assert.equal(await el('#iq-preview').isVisible(),false)
    for(const [name,v] of Object.entries({name:'Test Only',phone:'00000000',email:'independent@example.invalid',message:'Review sample'}))
      await el(form+'[name="'+name+'"]').fill(v)
    await el(form+'[name="consent"]').check()
    const resp=p.waitForResponse(r=>r.url()===site+'/api/inquiry/')
    await click(form+'[type="submit"]')
    const res=await resp
    assert.equal(res.status(),200)
    assert.match(res.headers()['cache-control'],/no-store/)
    await el('#iq-preview').waitFor()
    for(const key of ['email','line']){
      const target='#iq-'+key
      await click(target+' summary')
      const lines=await el(target+' li').allInnerTexts()
      assert.equal(lines.length,2)
      assert.match(lines[0],/品號 81 .*× 6/)
      assert.match(lines[1],/品號 230 .*× 1/)
    }
    assert.ok(await p.evaluate(()=>[localStorage,sessionStorage].every(s=>!Object.values(s).some(v=>/Test Only|00000000|example.invalid|Review sample/.test(v)))))
    await switchTo('/contact/')
    assert.equal(await qty.inputValue(),'6')
    assert.equal(await el(form+'[name="email"]').inputValue(),'')
    await click('#iq-rows [data-drop]')
    p.once('dialog',d=>d.accept())
    await click('#iq-clear')
    assert.equal(await el('#iq-rows li').count(),0)
    return {items:2,preview:res.status(),afterClear:0}
  })
  await test('消息分類、列表、前後文、跨語',async()=>{
    await open('/news/')
    await newPage('.nr-filters a[href*="shipping"]')
    assert.equal(await el('.nr-story').count(),3)
    await newPage('.nr-story')
    const story=routes.stories.find(s=>s.zh===new URL(p.url()).pathname)
    await switchTo(story.en)
    assert.equal(await el('.nr-reader p').count()>0,true)
    await newPage('.nr-adjacent a')
    await newPage('.nr-back')
    await newPage('.nr-pages [href*="news_page=2"]')
    assert.equal(await el('.nr-story').count(),1)
    return data()
  })
  await test('雙語隱私原文、404',async()=>{
    const lengths={}
    for(const path of ['/privacy-policy/','/en/privacy/']){
      await open(path,old)
      const original=norm(await el('.page-prose').innerText())
      await open(path)
      const current=norm(await el('.nr-reader').innerText())
      assert.ok(original.length>200)
      const exact=original===current
      assert.equal(original.replace('“we”','"we"'),current.replace('“we”','"we"'))
      lengths[path]={chars:original.length,exact,typography:exact?'':'“we” vs "we"'}
    }
    await open('/gone-test/',site,404)
    assert.equal((await data()).page,'missing')
    return lengths
  })
}
