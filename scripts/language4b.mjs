// A fresh prepared copy for every run. No writes to the user's interactive site.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { startFour } from './four-lab.mjs'
import { localBrowser } from './browser.mjs'
import { seedMenus } from './nav4b-seed.mjs'
import { translationStatus } from '../src/locale/status.mjs'
import {parse} from 'parse5'
import paths from '../src/site/paths.json' with { type:'json' }

const out = 'evidence/4b/language/'
mkdirSync(out,{recursive:true})
const result = {start:new Date(),complete:false,states:[],writes:[],reads:[],captures:[],errors:[],network:[]}
const {server,origin,api,project} = await startFour('language',4610)
assert.equal(origin,'http://localhost:4610')
result.copy = project.id
let browser, page, visitor, current
const note = (...args) => console.log(new Date().toISOString(),...args)
const pathOf = (type,item) => '/content/'+type+'/'+item.id
const list = async type => {
  const rows = []
  let cursor
  do {
    const response = await api('/content/'+type+'?limit=100&locale=zh-TW'+(cursor?'&cursor='+encodeURIComponent(cursor):''))
    rows.push(...response.items)
    cursor = response.nextCursor
  } while (cursor)
  return rows
}
async function capture(name, source=page) {
  await source.evaluate(()=>document.fonts.ready)
  await source.screenshot({path:out+name+'.png',animations:'disabled'})
  result.captures.push(name+'.png')
}
const fields = key => page.locator('#field-'+key)
const section = key => page.locator('[data-cl-section="'+key+'"]').click()
const expectAction = (method,path) => page.waitForResponse(r =>
  new URL(r.url()).pathname === '/_emdash/api'+path && r.request().method() === method)
async function open(path) {
  note('open',path.split('/')[2])
  current=path
  await page.goto('/_emdash/admin'+path+'?locale=zh-TW')
  await page.locator('[data-cl-translation][data-compared=true]').waitFor({state:'attached'})
  const basic=page.locator('[data-cl-section=basic]')
  await basic.waitFor({state:'attached'})
  if(['/content/news_categories/','/content/product_categories/'].some(prefix=>path.startsWith(prefix))){
    assert(await basic.isHidden())
    await fields('title_en').waitFor()
  }else await basic.waitFor()
  await page.waitForTimeout(350)
}
async function check(state, type=current.split('/')[2]) {
  const block=page.locator('[data-cl-locale="'+type+'"]')
  await page.locator('[data-cl-locale="'+type+'"][data-state="'+state+'"]').waitFor({state:'attached',timeout:6000})
  if(state==='翻譯已完成') assert(await block.isHidden())
  const message=(await block.innerText()).trim()
  result.states.push({type,state,message})
  note(type,state)
  return message
}
async function save() {
  const saved = expectAction('PUT',current)
  await page.keyboard.press('Control+s')
  const response=await saved
  result.writes.push({action:'Save',status:response.status(),path:current})
  assert.equal(response.status(),200)
  await page.waitForTimeout(300)
  return (await response.json()).data.item
}
async function publish(reason, shot, cancel=false) {
  await page.getByRole('button',{name:'發佈變更',exact:true}).click()
  const warning=page.locator('[role=dialog] [data-cl-publish-warning]')
  await warning.waitFor({timeout:6000})
  const text=await warning.innerText()
  assert.ok(text.includes('將不再顯示')&&text.includes(reason),text)
  if (shot) await capture(shot)
  if (cancel) {
    await page.getByRole('button',{name:'取消',exact:true}).click()
    await warning.waitFor({state:'hidden'})
    assert.ok((await api(current)).item.draftRevisionId)
    result.writes.push({action:'Cancel',path:current,text})
    return
  }
  const posted=expectAction('POST',current+'/publish')
  await page.locator('[data-confirm-action]').click()
  const response=await posted
  result.writes.push({action:'Publish',status:response.status(),path:current,text})
  assert.equal(response.status(),200)
  await page.locator('[data-cl-translation] [role=alert]').waitFor({state:'hidden',timeout:7500})
  assert.equal((await api(current)).item.status,'published')
}
async function stage(path,data) {
  const {_rev}=await api(path)
  const saved=await api(path,'PUT',{_rev,data})
  assert.equal(saved.item.status,'published')
  await api(path+'/publish','POST',{_rev:saved._rev})
}
async function read(key,expected=200) {
  const r=await fetch(origin+key,{redirect:'manual'})
  result.reads.push({key,status:r.status,expected})
  assert.equal(r.status,expected,key)
  return r.text()
}
const loc = value => decodeURIComponent(value)
async function routes({zh,en},allow) {
  const html=await read(zh)
  const other=await read(en,allow?200:404)
  const map=loc(await read('/sitemap.xml'))
  assert.ok(html.includes('rel="canonical"')&&html.includes('hreflang="zh-TW"')&&html.includes('property="og:title"'),zh)
  assert.equal(html.includes('hreflang="en"'),allow,zh)
  // The catalogue can restore its switch without reloading after a filter
  // change. A missing translation must leave every such placeholder inert.
  const switches=[]
  function collect(node){
    if(node.tagName==='a'&&node.attrs.some(a=>a.name==='data-switch'))
      switches.push(Object.fromEntries(node.attrs.map(a=>[a.name,a.value])))
    for(const child of node.childNodes??[])collect(child)
  }
  collect(parse(html))
  if(allow)assert.ok(switches.some(a=>a.class==='lang'&&a.lang==='en'),zh)
  for(const a of switches){
    assert.equal(Object.hasOwn(a,'hidden'),!allow,zh)
    if(allow)assert.equal(loc(new URL(a.href,origin).pathname),loc(en),zh)
    else assert.ok(!a.href,zh)
  }
  assert.equal(other.includes('rel="canonical"'),allow,en)
  assert.equal(other.includes('hreflang="zh-TW"'),allow,en)
  for(const path of [zh,en]) assert.equal(map.includes(origin+loc(path)+'</loc>'),path===zh||allow,'map '+path)
  return {html,other}
}
async function clearBody(name) {
  const editor = page.locator('[data-editorial-field="'+name+'"] .ProseMirror')
  await editor.focus()
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('Control+Shift+End')
  await page.keyboard.press('Backspace')
  if ((await editor.textContent()).trim()) await editor.fill('')
  await page.waitForTimeout(200)
  assert.equal((await editor.textContent()).trim(),'')
}
async function conflict(path) {
  await open(path)
  const stale=await page.context().newPage()
  await stale.goto('/_emdash/admin'+path+'?locale=zh-TW')
  await stale.locator('[data-cl-translation][data-compared=true]').waitFor({state:'attached'})
  await stale.locator('[data-cl-section=images]').click()
  await section('images')
  await page.locator('.cl-language select').selectOption('zh')
  await fields('alt_zh').fill('本機衝突檢查')
  await save()
  const currentRev=(await api(path))._rev
  const isSave=r=>r.method()==='PUT'&&new URL(r.url()).pathname==='/_emdash/api'+path
  let puts=0
  stale.on('request',r=>{if(isSave(r))puts++})
  await stale.locator('.cl-language select').selectOption('en')
  await stale.locator('#field-alt_en').fill('Local conflict check')
  const response=stale.waitForResponse(r=>isSave(r.request()))
  await stale.keyboard.press('Control+s')
  assert.equal((await response).status(),409)
  await stale.locator('[data-cl-conflict=CONFLICT]').waitFor()
  await stale.keyboard.press('Control+s')
  await stale.waitForTimeout(1500)
  assert.equal(puts,1)
  assert.equal((await api(path))._rev,currentRev)
  await capture('17-conflict',stale)
  result.conflict={save:200,stale:409,puts,revisionPreserved:true}
  await stale.close()
}
async function monitor(tab) {
  tab.on('pageerror',e=>result.errors.push(e.message))
  tab.on('console',m=>{
    if(m.type()==='error')result.errors.push([m.text().slice(0,160),m.location().url.split('?')[0]])
  })
  tab.on('response',r=>{
    if (r.status()>=400) result.network.push({status:r.status(),path:new URL(r.url()).pathname})
  })
  tab.setDefaultTimeout(50000)
}
try {
  result.menus=await seedMenus(api)
  const products=await list('products'), categories=await list('product_categories')
  const news=await list('news'), topics=await list('news_categories')
  const item=code=>products.find(i=>i.data.code===code)
  const product=code=>pathOf('products',item(code))
  const url=code=>paths.products.find(i=>i.code===code)
  const p70=product('70'), initial=(await api(p70)).item.data
  const selected=paths.categories.find(c=>c.slug==='antidepressants')
  const article=pathOf('news',news.find(n=>n.slug==='article-2516'))
  const preserved=pathOf('news',news.find(n=>n.slug==='article-2729'))
  const prior=(await api(preserved))._rev
  const pages=pathOf('site_pages',(await list('site_pages'))[0])
  const homepage=pathOf('homepages',(await list('homepages'))[0])
  result.base={products:products.length,categories:categories.length,articles:news.length,topics:topics.length,
    status:products.reduce((acc,p)=>{
      const {state}=translationStatus('products',p.data)[0]
      acc[state]=(acc[state]||0)+1
      return acc
    },{})}
  assert.equal(products.length,176)
  assert.equal(categories.length,44)
  assert.equal(translationStatus('products',item('223').data)[0].state,'翻譯已完成')
  note('initial snapshot',result.base)
  await api('/auth/me','POST',{action:'dismissWelcome'})
  ;({browser,page}=await localBrowser(origin))
  await monitor(page)
  result.chrome=browser.version()
  const anonymous=await browser.newContext({baseURL:origin,locale:'zh-TW',viewport:{width:1366,height:875}})
  await anonymous.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort())
  visitor=await anonymous.newPage()
  await monitor(visitor)
  await page.goto('/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin/content/products')
  await page.waitForURL('**/admin/content/products')
  await page.locator('tbody tr').first().waitFor()

  // Inspect the real added product without modifying it, even in this copy.
  await open(product('123456'))
  assert.match(await check('翻譯未完成'),/成分/)
  await capture('01-missing')
  await page.locator('[data-cl-field=ingredient_en]:visible').first().click()
  assert.ok(await fields('ingredient_en').isVisible())
  const added='/drug/'+encodeURIComponent(item('123456').slug)+'/'
  await routes({zh:added,en:'/en'+added},false)
  await open(pathOf('news_categories',topics.find(t=>t.slug==='website')))
  await check('尚未翻譯')
  await capture('02-untranslated')
  await open(preserved)
  const previous=(await api(preserved)).item
  await check(translationStatus('news',previous.data,previous.liveData)[0].state)
  // Verify that an explicitly related item is filtered after English goes away.
  await stage(product('233'),{related:[item('70').translationGroup]})
  const productChecks = async (phase,allow) => {
    note('anonymous',phase)
    const {html}=await routes(url('70'),allow)
    assert.ok(!html.includes('本機翻譯檢查')||phase==='missing')
    for(const lang of ['zh','en']) {
      const allowed=lang==='zh'||allow
      const prefix=lang==='zh'?'':'/en'
      const index=JSON.parse(await read(prefix+'/index.json'))
      assert.equal(index.some(p=>p.code==='70'),allowed)
      assert.equal(index.some(p=>p.code==='123456'),lang==='zh')
      const cards=JSON.parse(await read('/api/catalogue.json?lang='+lang+'&code=70'))
      assert.equal(cards.some(p=>p.code==='70'),allowed)
      for(const route of ['/products/?q=AC42570100','/search/?q=AC42570100','/categories/antidepressants/?size=48']){
        assert.equal((await read(prefix+route)).includes('data-code="70"'),allowed,phase+prefix+route)
      }
      assert.equal((await read(url('233')[lang])).includes('data-product="70"'),allowed,phase+' related '+lang)
    }
  }
  await productChecks('before',true)
  await open(p70)
  await check('翻譯已完成')
  await capture('03-complete')
  await section('images')
  await page.locator('.cl-language select').selectOption('zh')
  await fields('alt_zh').fill('本機翻譯檢查')
  await check('待重新確認')
  await save()
  await open(p70)
  await check('待重新確認')
  await capture('04-check-again')
  await section('content')
  await page.locator('.cl-language select').selectOption('en')
  await fields('ingredient_en').fill('')
  const saved=await save()
  assert.ok(!saved.data.ingredient_en&&saved.liveData.ingredient_en===initial.ingredient_en)
  await check('翻譯未完成')
  await capture('05-draft')
  await publish('缺少英文成分','06-publish-warning',true)
  await productChecks('draft',true)
  await publish('缺少英文成分')
  await productChecks('missing',false)
  await visitor.goto('/en/products/?q=AC42570100')
  await visitor.locator('#query').waitFor()
  assert.equal(await visitor.locator('#results [data-code="70"]').count(),0)
  await capture('07-en-filtered',visitor)
  await visitor.goto(url('70').zh)
  assert.equal(await visitor.locator('#mast a.lang').count(),0)
  await capture('08-zh-visible',visitor)
  await section('content')
  await page.locator('.cl-language select').selectOption('en')
  await fields('ingredient_en').fill(initial.ingredient_en)
  await section('images')
  await page.locator('.cl-language select').selectOption('zh')
  await fields('alt_zh').fill(initial.alt_zh||'')
  const repaired=await save()
  assert.ok(repaired.data.english_enabled)
  assert.ok(!repaired.liveData.english_enabled)
  await routes(url('70'),false)
  await page.goto('/robots.txt')
  await api(p70+'/publish','POST',{_rev:(await api(p70))._rev})
  await productChecks('restored',true)
  // Simulate a deliberately withheld complete legacy translation.
  await stage(p70,{english_enabled:false})
  await open(p70)
  await section('content')
  await page.locator('.cl-language select').selectOption('en')
  assert(await fields('english_enabled').isHidden())
  await check('未啟用英文')
  await section('images')
  await page.locator('.cl-language select').selectOption('zh')
  await fields('alt_zh').fill('本機英文停用測試')
  assert.ok(!(await save()).data.english_enabled)
  await capture('09-disabled')
  await productChecks('disabled',false)
  await section('content')
  await page.locator('.cl-language select').selectOption('en')
  await fields('title_en').fill(initial.title_en+' revised')
  assert.ok((await save()).data.english_enabled)
  await page.getByRole('button',{name:'發佈變更',exact:true}).click()
  const warning=page.locator('[role=dialog] [data-cl-publish-warning]')
  await warning.waitFor()
  assert.match(await warning.innerText(),/英文版也會公開/)
  await capture('10-release-warning')
  await page.getByRole('button',{name:'取消',exact:true}).click()
  await page.goto('/robots.txt')
  await stage(p70,{english_enabled:true,title_en:initial.title_en,alt_zh:initial.alt_zh||''})
  await routes(url('70'),true)

  // The original user-edited article is excluded from all writes.
  const checks = [
    [pathOf('product_categories',categories.find(c=>c.slug===selected.slug)),selected,'title_en','英文藥品分類','11-product-category'],
    [pathOf('news_categories',topics.find(t=>t.slug==='products')),{zh:'/news/category/products/',en:'/en/latest-news/category/products/'},'title_en','英文消息分類','12-news-category'],
    [article,paths.stories.find(s=>s.id===2516),'body_en','文章內文','13-news'],
    [pages,{zh:'/privacy-policy/',en:'/en/privacy/'},'privacy_body_en','隱私權政策','14-privacy'],
    [pages,{zh:'/contact/',en:'/en/contact-us/'},'title_en','聯絡頁標題','15-contact'],
    [homepage,{zh:'/',en:'/en/'},'heading_en','主標題','16-home']
  ]
  for(const [path,urls,field,reason,shot] of checks){
    await routes(urls,true)
    await open(path)
    if(path===pages || path===homepage || path===article)await page.locator('.cl-language select').selectOption('en')
    if(field.includes('body')){
      await section(path===pages?'privacy':'article')
      await clearBody(field)
    }else await fields(field).fill('')
    await save()
    await routes(urls,true)
    await publish(reason,shot)
    await routes(urls,false)
    if (field==='privacy_body_en') await routes({zh:'/contact/',en:'/en/contact-us/'},true)
  }
  assert.equal(prior,(await api(preserved))._rev)
  result.existingDraftUnchanged=true
  await conflict(p70)
  for(const route of ['/en/products/','/en/latest-news/',url('70').en]){
    const html=await read(route)
    for(const href of ['/en/','/en/privacy/','/en/contact-us/',selected.en,'/en/latest-news/category/products/','/en/news-sample-5-en/'])
      assert.ok(!html.includes('href="'+href+'"'),route+' still links '+href)
  }
  assert.deepEqual(result.errors,[])
  assert.deepEqual(result.network,[])
  result.complete=true
} catch (error) {
  if (page && !page.isClosed()) await capture('debug').catch(()=>{})
  result.failure=String(error).slice(0,300)
  throw error
} finally {
  await browser?.close()
  await api('/auth/logout','POST',{}).catch(()=>{})
  result.flags=server.flags()
  await server.close()
  result.end=new Date()
  writeFileSync(out+(result.complete?'results':'attempt')+'.json',JSON.stringify(result,null,2)+'\n')
  note('done',result.complete,result.reads.length,result.writes.length)
}
