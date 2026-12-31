// Run via node scripts/p6a-admin.mjs p6a-XXXXXX --check-link. Local synthetic fixture only.
// The optional --layout-probe compares browser-only styles on the previous package.
import {rehearsal} from './p6a-lab.mjs'
import assert from 'node:assert/strict'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join, extname, resolve} from 'node:path'

const root = resolve(import.meta.dirname,'..')
const trial = process.argv[2]
assert.match(trial||'',/^p6a-[a-zA-Z0-9]{6}$/)
const strict=process.argv[3]==='--check-link'
assert(!process.argv[3]||strict||process.argv[3]==='--layout-probe')
const digest = x => createHash('sha256').update(x).digest('hex')
const audit = {trial,mode:process.argv[3]||'baseline',start:new Date(),script:digest(readFileSync(import.meta.filename)),complete:false,
  network:{blocked:0,assets:0,worker:0,errors:[],bridge:0,pageErrors:0},checks:[],screens:[]}
const run = Date.now().toString()
const out = join(root,'evidence/6a/f',run)
const temp = join(root,'.local/p6a-f',run)
mkdirSync(temp,{recursive:true})
const check=(name,value=true)=>{audit.checks.push({name,value});console.log(name)}
const types = {'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json',
  '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml',
  '.avif':'image/avif','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.ico':'image/x-icon'}
const shots = new Map()
let step='start'
async function more({browser,api,mf,dir,manifest,cookies,origin,report,db}){
  audit.lab=report.state
  const ctx=await browser.newContext({serviceWorkers:'block',locale:'zh-TW',acceptDownloads:false,
    viewport:{width:1440,height:960},baseURL:origin})
  const net=audit.network
  await ctx.routeWebSocket('**/*',socket=>{net.blocked++;socket.close()})
  await ctx.route('**/*',async route=>{
    const req=route.request(), u=new URL(req.url())
    if(u.origin!==origin||u.username||u.password){net.blocked++;return route.abort()}
    try{
      const file='workers/default/assets'+decodeURIComponent(u.pathname)
      if(Object.hasOwn(manifest,file)&&types[extname(file)]&&req.method()==='GET'){
        const body=readFileSync(join(dir,file))
        assert(digest(body)===manifest[file])
        net.assets++
        return await route.fulfill({status:200,body,contentType:types[extname(file)]})
      }
      const headers=await req.allHeaders()
      for(const h of ['host','content-length','connection','accept-encoding','cookie'])delete headers[h]
      headers.cookie=[...cookies.values()].join('; ')
      const res=await mf.dispatchFetch(u.href,{method:req.method(),headers,redirect:'manual',body:req.postDataBuffer()??undefined})
      net.worker++
      for(const c of res.headers.getSetCookie())cookies.set(c.split('=')[0],c.split(';')[0])
      const reply=Object.fromEntries(res.headers)
      for(const h of ['content-length','content-encoding','set-cookie','transfer-encoding','connection'])delete reply[h]
      if(res.status>=400)net.errors.push([res.status,req.method(),u.pathname.replace(/[0-9A-HJKMNP-TV-Z]{26}/g,':id')])
      await route.fulfill({status:res.status,headers:reply,body:Buffer.from(await res.arrayBuffer())})
    }catch{
      net.bridge++
      await route.abort().catch(()=>{})
    }
  })
  const p=await ctx.newPage()
  p.on('pageerror',()=>net.pageErrors++)
  p.setDefaultTimeout(12500)
  const shot=async(name,page=p)=>{
    await page.evaluate(()=>document.fonts.ready)
    await page.waitForTimeout(250)
    shots.set(name,await page.screenshot({animations:'disabled'}))
    audit.screens.push({file:name+'.png',...page.viewportSize(),overflow:await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)})
  }
  const list='/_emdash/admin/content/'
  const tab=key=>p.locator('[data-cl-section="'+key+'"]').click()
  const rows=p.locator('tbody tr')
  const editor=async()=>{
    await p.locator('[data-cl-translation][data-compared=true]').waitFor()
    await p.locator('[data-cl-section=basic]').waitFor()
  }
  const open=async(collection,slug)=>{
    step=collection
    const {item}=await api('/content/'+collection+'/'+slug)
    await p.goto(list+collection+'/'+item.id+'?locale=zh-TW')
    await editor()
    return item
  }
  const discardButton=collection=>collection==='products'
    ? p.getByRole('button',{name:'捨棄變更',exact:true})
    : p.locator('[data-cl-action=review-discard]')
  const save=async(collection,before,expected)=>{
    step='save '+collection
    const path='/content/'+collection+'/'+before.id
    const [r]=await Promise.all([p.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/_emdash/api'+path),p.keyboard.press('Control+s')])
    assert.equal(r.status(),200)
    await discardButton(collection).waitFor()
    const {item}=await api(path)
    assert(item.draftRevisionId&&before.liveRevisionId===item.liveRevisionId)
    for(const [key,value] of Object.entries(expected))assert.deepEqual(item.data[key],value)
    check(collection+' draft, live revision unchanged',{fields:Object.keys(expected),version:item.version})
  }
  const discard=async(collection,before,screen=false)=>{
    step='discard '+collection
    await discardButton(collection).click()
    await p.locator('[data-cl-discard][open]').waitFor()
    if(screen)await shot('review')
    await Promise.all([p.waitForEvent('domcontentloaded'),p.locator('[data-cl-action=confirm-discard]').click()])
    await editor()
    const {item}=await api('/content/'+collection+'/'+before.id)
    assert(!item.draftRevisionId&&item.liveRevisionId===before.liveRevisionId)
    assert.deepEqual(item.data,before.data)
    check(collection+' restored')
  }
  try{
    step='list'
    await api('/auth/me','POST',{action:'dismissWelcome'})
    await p.goto(list+'products')
    await rows.nth(19).waitFor()
    const ids=()=>rows.evaluateAll(rows=>rows.map(row=>row.querySelector('a[href*="/content/products/"]')?.pathname))
    const first=await ids()
    assert.equal(new Set(first).size,20)
    await shot('list')
    step='next'
    const next=p.getByRole('button',{name:/下一頁|Next page/})
    await next.scrollIntoViewIfNeeded()
    await shot('pagination')
    const covered=await next.evaluate(b=>{
      const {left,top,width,height}=b.getBoundingClientRect()
      return document.elementFromPoint(left+width/2,top+height/2)?.closest('#chia-order')?.id==='chia-order'
    })
    check('next button centre covered by sorting link',covered)
    if(strict)assert(!covered)
    if(covered)await next.press('Enter')
    else await next.click()
    await p.waitForFunction(first=>{const a=document.querySelector('tbody tr a[href*="/content/products/"]');return a&&!first.includes(a.pathname)},first)
    await rows.nth(19).waitFor()
    const second=await ids()
    assert.equal(new Set(first.concat(second)).size,40)
    const prev=p.getByRole('button',{name:/上一頁|Previous page/})
    if(covered)await prev.press('Enter')
    else await prev.click()
    await p.waitForFunction(path=>document.querySelector('tbody tr a[href*="/content/products/"]')?.pathname===path,first[0])
    assert.deepEqual(await ids(),first)
    check('20 + 20 distinct rows and return')
    step='search'
    for(const term of ['Trial sample 071','演練樣品 042','TRIAL-001']){
      const [r]=await Promise.all([p.waitForResponse(r=>{const url=new URL(r.url());return url.pathname==='/_emdash/api/content/products'&&url.searchParams.get('q')===term}),
        p.getByPlaceholder(/搜尋.*商品|Search.*商品/).first().fill(term)])
      const matches=(await r.json()).data.items
      assert.deepEqual(matches.map(x=>x.data.code),['TRIAL-'+term.slice(-3)])
      await rows.locator('a[href*="'+matches[0].id+'"]').first().waitFor()
      assert.equal(await rows.count(),1)
      check('search '+term)
    }
    await shot('search')
    step='product'
    const product=(await api('/content/products/trial-product-001')).item
    await rows.locator('a[href*="'+product.id+'"]').first().click()
    await editor()
    const keys=[]
    for(const key of ['basic','images','zh','en','packaging']){
      await tab(key)
      keys.push(...await p.locator('[data-editorial-field]:visible').evaluateAll(nodes=>nodes.map(n=>n.dataset.editorialField)))
    }
    assert.equal(new Set(keys).size,21)
    assert.equal(await p.locator('[data-cl-section]').count(),5)
    await tab('basic')
    assert.equal(await p.locator('[data-editorial-field]').count(),29)
    await p.locator('[data-cl-advanced] button').click()
    assert.equal(await p.locator('[data-editorial-field^=seo_]:visible').count(),4)
    check('5 product tabs, optional SEO and preserved relations')
    await shot('advanced')
    await tab('zh')
    await p.locator('#field-title_zh').fill('雙語存稿測試')
    await tab('en')
    await p.locator('#field-title_en').fill('Bilingual local draft')
    await save('products',product,{title_zh:'雙語存稿測試',title_en:'Bilingual local draft',related:product.data.related})
    await discard('products',product,true)
    const category=await open('product_categories','trial-category-008')
    const parent=p.locator('[data-cl-picker=parent]')
    await parent.locator('summary').click()
    await parent.locator('input').fill('trial-category-038')
    assert.equal(await parent.locator('[data-choice]').count(),0)
    await parent.locator('input').fill('trial-category-002')
    const option=parent.locator('[data-choice]')
    const id=await option.getAttribute('data-choice')
    await option.click()
    await parent.locator('summary').click()
    await save('product_categories',category,{parent:[id]})
    await shot('category')
    await discard('product_categories',category)
    const home=await open('homepages','home')
    await tab('featured')
    const featured=p.locator('[data-cl-picker=featured]')
    await featured.locator('li').first().filter({hasText:'TRIAL-008'}).waitFor()
    await featured.getByLabel('上移第 2 項').click()
    const order=home.data.featured.slice()
    order.unshift(order.splice(1,1)[0])
    await tab('basic')
    await p.locator('#field-heading_zh').fill('草稿首頁測試')
    await save('homepages',home,{heading_zh:'草稿首頁測試',featured:order})
    step='preview'
    const panel=p.locator('[data-cl-published]')
    await panel.locator('summary').click()
    const frame=p.frameLocator('[data-cl-published] iframe')
    for(const [lang,width] of [['zh',1440],['en',390]]){
      if(lang==='en')await panel.locator('[data-path="/en/"]').click()
      await panel.locator('[data-width="'+width+'"]').click()
      await frame.locator('#hero h1').filter({hasText:home.data['heading_'+lang]}).waitFor()
      assert.equal(await frame.locator('body').evaluate(b=>b.ownerDocument.defaultView.innerWidth),width)
      await shot('preview-'+lang)
      check(lang+' live home '+width)
    }
    await panel.locator('summary').click()
    await discard('homepages',home)
    if(strict){
      for(const [kind,slug] of [['site_settings','global'],['site_pages','pages'],['news_categories','trial-topic-001'],['news','trial-news-001']]){
        const original=await open(kind,slug)
        const title_zh='本機合成測試 '+kind
        await p.locator('#field-title_zh').fill(title_zh)
        await save(kind,original,{title_zh})
        await discard(kind,original)
      }
    }
    step='order'
    await p.goto(list+'products')
    await rows.nth(19).waitFor()
    await p.locator('#chia-order').click()
    const sort=p.locator('[data-cl-order]')
    const ordered=sort.locator('tbody tr')
    await ordered.nth(19).waitFor()
    assert.equal(await sort.locator('.toolrow h2 span').innerText(),'175')
    const search=sort.locator('[type=search]')
    await search.fill('trial004')
    assert.equal(await ordered.count(),1)
    await search.fill('')
    const fourth=sort.locator('[data-slug="trial-product-004"]')
    await fourth.locator('.rank-number').click()
    await fourth.locator('form input').fill('3')
    await fourth.getByText('確定',{exact:true}).click()
    assert.equal(await fourth.getAttribute('data-position'),'3')
    await sort.locator('.toolrow .accent').click()
    await sort.locator('dialog[open]').waitFor()
    await shot('sort-confirm',p)
    await sort.locator('dialog[open] .primary').click()
    await sort.waitFor({state:'detached'})
    await p.reload()
    await p.locator('#chia-order').click()
    await ordered.nth(19).waitFor()
    assert.equal(await fourth.getAttribute('data-position'),'3')
    const ranks=await db.prepare('SELECT code,rank FROM ec_products WHERE status=? ORDER BY rank LIMIT 4').bind('published').all()
    assert.deepEqual(ranks.results.map(r=>r.code),['TRIAL-001','TRIAL-002','TRIAL-004','TRIAL-003'])
    check('single confirmed rank survives reload',ranks.results)
    const priorViewport=p.viewportSize()
    await p.setViewportSize({width:390,height:844})
    await shot('sort-mobile',p)
    await sort.locator('.toolrow .cancel').click()
    if(priorViewport)await p.setViewportSize(priorViewport)
    assert.equal(await db.prepare('SELECT count(*) n FROM chia_reference_write').first('n'),0)
    // Optional visual experiment on a throwaway DOM only. Never score a proposed style as shipped.
    if(strict||process.argv[3]==='--layout-probe'){
      step=strict?'check built links':'preview-only link positioning'
      const probe=await ctx.newPage()
      await probe.goto(list+'products')
      await probe.locator('tbody tr').nth(19).waitFor()
      await probe.locator('[data-cl-products] #chia-order').waitFor()
      const measure=async(name,width,height)=>{
        await probe.setViewportSize({width,height})
        await probe.waitForTimeout(450)
        const result=await probe.evaluate(()=>{
          const link=document.querySelector('#chia-order')
          if(!link)return {missing:true}
          const box=link.getBoundingClientRect()
          const center=b=>document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)
          const hits=[]
          for(const el of document.querySelectorAll('a,button,input,select,[role=button]')){
            if(el===link)continue
            const b=el.getBoundingClientRect()
            const w=Math.min(box.right,b.right)-Math.max(box.left,b.left)
            const h=Math.min(box.bottom,b.bottom)-Math.max(box.top,b.top)
            if(w>0&&h>0)hits.push({label:el.getAttribute('aria-label')||el.tagName,row:!!el.closest('tbody'),
              areaPercent:Math.round(100*w*h/b.width/b.height),center:link.contains(center(b))})
          }
          return {x:Math.round(box.x),y:Math.round(box.y),hittable:link.contains(center(box)),hits}
        })
        if(strict){
          assert(result.hittable)
          assert.deepEqual(result.hits,[])
          assert.equal(await probe.locator('#chia-order').count(),1)
          if(name==='products')assert.equal(await probe.locator('button#chia-order').count(),1)
          else assert.equal(await probe.locator('#chia-order').getAttribute('href'),'/catalog-order/?collection='+name)
          check('packaged '+name+' link '+width,result)
          await shot(name+'-'+width,probe)
        }else{
          check('probe only: '+name+' '+width,result)
          await shot('probe-'+name+'-'+width,probe)
        }
      }
      if(strict){
        const clickNext=async()=>{
          const before=await probe.locator('tbody tr a').first().getAttribute('href')
          await probe.getByRole('button',{name:/下一頁|Next page/}).click()
          await probe.waitForFunction(before=>{const a=document.querySelector('tbody tr a');return a&&a.getAttribute('href')!==before},before)
          await probe.getByRole('button',{name:/上一頁|Previous page/}).click()
          await probe.waitForFunction(before=>document.querySelector('tbody tr a')?.getAttribute('href')===before,before)
        }
        for(const [width,height] of [[1440,960],[1280,768],[390,844]]){
          await measure('products',width,height)
          await clickNext()
          check('click next and previous '+width)
        }
        await probe.setViewportSize({width:1440,height:960})
        for(const kind of ['product_categories','news_categories','products']){
          await probe.locator('a[href*="/admin/content/'+kind+'"]').first().click()
          await probe.waitForURL(u=>u.pathname===list+kind)
          await probe.locator('tbody tr').first().waitFor()
          await probe.locator('#chia-order').waitFor()
          if(kind!=='products')await measure(kind,1440,960)
          else assert.equal(await probe.locator('button#chia-order').count(),1)
          check('sidebar navigation to '+kind)
        }
      }else{
        await measure('as-built',1440,960)
        await measure('as-built',390,844)
        await probe.addStyleTag({content:'#chia-order{bottom:5.5rem}'})
        await measure('raised',1440,960)
        await measure('raised',1280,768)
        await probe.addStyleTag({content:'#chia-order{position:static;display:inline-block;white-space:nowrap;margin-inline-end:.75rem}'})
        await probe.evaluate(()=>document.querySelector('[data-cl-list-review]').prepend(document.querySelector('#chia-order')))
        await measure('inline',1440,960)
        await measure('inline',1280,768)
        await measure('inline',390,844)
      }
      await probe.close()
    }
    assert.equal(net.blocked+net.pageErrors+net.bridge,0)
    assert.deepEqual(net.errors,[])
  }catch(e){
    await p.screenshot({path:join(temp,'failure.png')}).catch(()=>{})
    for(const page of ctx.pages())if(page!==p)await page.screenshot({path:join(temp,'other.png')}).catch(()=>{})
    throw e
  }finally{await ctx.close()}
}
try{
  const result=await rehearsal(trial,{port:4876,more})
  assert(result.complete)
  audit.complete=true
  audit.browser=result.browser
  audit.hashes=result.hashes
  audit.labSource=result.source
  audit.seedSource=result.seedSource
  mkdirSync(out,{recursive:true})
}catch(e){
  audit.failure={step,type:e.name,code:e.code,line:e.stack?.match(/p6a-(?:admin|lab)\.mjs:\d+:\d+/g)}
  console.error(audit.failure,audit.network)
  process.exitCode=1
}finally{
  audit.end=new Date()
  const dir=audit.complete?out:temp
  for(const [name,bytes] of shots)writeFileSync(join(dir,name+'.png'),bytes,{flag:'wx'})
  writeFileSync(join(dir,'run.json'),JSON.stringify(audit,null,2)+'\n',{flag:'wx'})
  console.log(dir)
}
