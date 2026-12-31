import {startFour} from './four-lab.mjs'
import {adminPage,localBrowser} from './browser.mjs'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const out={started:new Date(),checks:[],issues:[],writes:[]}
const {api,origin,server,project}=await startFour('ui',4653)
const prefix='evidence/4d/ui-'+project.id
out.lab=project.id
const save=()=>writeFileSync(prefix+'.json', JSON.stringify(out,null,2))
const check=(name,value,details)=>{console.log(name,value,details);out.checks.push({name,ok:!!value,details});save();assert.ok(value,name)}
let browser,page
const capture=async name=>page.screenshot({path:prefix+'-'+name+'.png',animations:'disabled'})
const select=k=>page.locator('[data-cl-section="'+k+'"]').click()
const status=async k=>{
  await page.locator('[data-cl-locale][data-state="'+k+'"]').first().waitFor({timeout:4500})
  ;(out.states ??= []).push(k)
}
const picker=k=>page.locator('[data-cl-picker="'+k+'"]')
const open=async url=>{
  await page.goto('/_emdash/admin'+url+'?locale=zh-TW')
  await page.locator('[data-cl-section=basic]').waitFor()
  if (!url.endsWith('/new')) await page.locator('[data-cl-translation][data-compared=true]').waitFor()
}
const ready=async k=>{
  await picker(k).locator('summary').click()
  await picker(k).locator('[data-choice]').first().waitFor()
}
const put=async url=>{
  const request=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/_emdash/api'+url)
  await page.keyboard.press('Control+s')
  const res=await request
  check('versioned PUT '+url, res.status()===200 && !!res.request().postDataJSON()._rev,res.status())
  await res.finished()
  await page.waitForTimeout(200)
  return (await api(url)).item
}
const get=async path=>(await api('/content/'+path)).item
try {
  await api('/auth/me','POST',{action:'dismissWelcome'})
  const pending=(await api('/content/news/article-2729'))._rev
  const original=await api('/content/products/product-70')
  const url='/content/products/'+original.item.id
  const related=[(await get('products/product-234')).translationGroup]
  const seeded=await api(url,'PUT',{_rev:original._rev,data:{related}})
  await api(url+'/publish','POST',{_rev:seeded._rev})
  const product=(await api(url)).item
  assert.deepEqual(product.data.related,related)
  ;({browser,page}=await localBrowser(origin))
  out.chrome=browser.version()
  page.setDefaultTimeout(16000)
  page.on('pageerror',e=>out.issues.push(e.message.slice(0,160)))
  page.on('response',r=>{
    const method=r.request().method(),path=new URL(r.url()).pathname
    if(path.startsWith('/_emdash/api/content/') && !path.endsWith('/lock') && method!=='GET') out.writes.push({method,path,status:r.status()})
  })
  await adminPage(page)
  await open(url)
  const panel=page.locator('[data-emdash-outside=terms]')
  const choose=panel.locator('button[aria-label^="選擇"]')
  await choose.waitFor()
  check('three basic fields, five tabs, official draft',await page.locator('[data-editorial-field]:visible').count()===3 &&
    await page.locator('[data-cl-section]').count()===5 && await page.locator('[data-cl-translation][data-source=editorDraft]').count()===1)
  assert.deepEqual(await page.locator('[data-cl-section]').allTextContents(),['基本資料','商品圖片','中文內容','英文內容','包裝規格'])
  check('no duplicate picker or review',await picker('categories').count()===0 && !await page.locator('[data-cl-review]').isVisible())
  await status('翻譯已完成')
  await select('en')
  await page.locator('#field-title_en').fill('')
  await status('翻譯未完成')
  await page.locator('[data-cl-field=title_en]:visible').first().click()
  check('English warning jumps to field',await page.locator('#field-title_en').evaluate(el=>document.activeElement===el))
  await page.locator('#field-title_en').fill(product.data.title_en)
  await page.locator('#field-english_enabled').click()
  await status('未啟用英文')
  await page.locator('#field-english_enabled').click()
  await status('翻譯已完成')
  await select('zh')
  await page.locator('#field-title_zh').fill(product.data.title_zh+'-UI')
  await status('待重新確認')
  await page.locator('#field-title_zh').fill(product.data.title_zh)
  await status('翻譯已完成')
  await select('basic')
  const termsPath=url+'/terms/chia_medicine'
  const assignments=async()=> (await api(termsPath)).terms.map(t=>t.id).sort()
  assert.deepEqual(await assignments(),product.data.categories.toSorted())
  await choose.click()
  const cat=page.locator('[role=group][aria-label*="藥品分類"]')
  await cat.locator('[role=checkbox][aria-disabled=true]').first().waitFor()
  const first=cat.locator('[role=checkbox][aria-disabled=false][aria-checked=false]').first()
  const savedTerms=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith(termsPath))
  await first.click()
  assert.equal((await savedTerms).status(),200)
  const ordered=(await get('products/'+product.id)).data.categories
  assert.deepEqual(await assignments(),ordered.toSorted())
  assert.equal(ordered.length,product.data.categories.length+1)
  await page.keyboard.press('Escape')
  const advanced=page.locator('[data-cl-advanced] button')
  const override=page.locator('#field-seo_title_en')
  assert(!await override.isVisible())
  await advanced.click()
  assert.equal(await override.inputValue(),'')
  await override.fill('Manual title')
  await capture('advanced')
  const saved=await put(url)
  assert.equal(saved.data.seo_title_en,'Manual title')
  assert.equal(saved.data.seo_title_zh,product.data.seo_title_zh)
  assert.deepEqual(saved.data.related,product.data.related)
  assert.deepEqual(saved.data.categories,ordered)
  check('manual SEO preserves imported defaults and relations',saved.liveRevisionId===product.liveRevisionId)
  await override.fill('')
  await advanced.click()
  assert(!await override.isVisible())
  await select('zh')
  await page.locator('#field-title_zh').fill(product.data.title_zh+'-改名')
  await status('待重新確認')
  const renamed=await put(url)
  assert.equal(renamed.data.title_zh, product.data.title_zh+'-改名')
  assert.equal(renamed.data.seo_title_en || '', '')
  assert.equal(renamed.data.seo_title_zh || '', '')
  assert.equal(renamed.liveData.title_zh,product.data.title_zh)
  await page.locator('#field-title_zh').fill(product.data.title_zh)
  await select('images')
  const album=page.locator('[data-editorial-field=gallery]')
  const promote=album.getByRole('button',{name:'設為主圖'})
  await promote.last().waitFor()
  check('one native album with one cover',!await page.locator('[data-editorial-field=photo]').isVisible() &&
    await album.locator('[data-cl-cover=main]').count()===1 && await promote.count()===2)
  await promote.last().click()
  const photos=await put(url)
  const [firstPhoto,secondPhoto,thirdPhoto]=product.data.gallery.map(row=>row.photo.id)
  assert.deepEqual(photos.data.gallery.map(row=>row.photo.id),[thirdPhoto,firstPhoto,secondPhoto])
  check('draft cover moves to first without changing live',photos.data.photo.id===thirdPhoto && photos.liveData.photo.id===firstPhoto)
  await select('packaging')
  const visibleFields=()=>page.locator('[data-editorial-field]:visible').evaluateAll(nodes=>nodes.map(node=>node.dataset.editorialField))
  assert.deepEqual(await visibleFields(),['specification_zh','specification_en'])
  const zhSpec=page.getByRole('textbox',{name:/中文｜產品規格/})
  const enSpec=page.getByRole('textbox',{name:/英文｜產品規格/})
  await zhSpec.fill(product.data.specification_zh+' 測試')
  await enSpec.fill(product.data.specification_en+' test')
  const updated=await put(url)
  assert.equal(updated.data.specification_zh,product.data.specification_zh+' 測試')
  assert.equal(updated.data.specification_en,product.data.specification_en+' test')
  assert.deepEqual(updated.data.packs,product.data.packs)
  check('native specifications only, legacy packs preserved',!(await visibleFields()).includes('packs'))
  await zhSpec.fill(product.data.specification_zh)
  await enSpec.fill(product.data.specification_en)
  await select('en')
  await page.locator('#field-ingredient_en').fill('')
  await status('翻譯未完成')
  const staged=await put(url)
  const warning=page.locator('[role=dialog] [data-cl-publish-warning]')
  const publish=async()=>{
    await page.locator('button[aria-label="發佈變更"][aria-haspopup="dialog"]').click()
    await warning.waitFor()
    assert.match(await warning.innerText(),/將不再顯示.*缺少英文成分/)
  }
  await publish()
  await capture('warning')
  await page.getByRole('button',{name:'取消',exact:true}).click()
  await page.locator('[data-confirm-action]').waitFor({state:'detached'})
  check('cancel retains original live', (await api(url)).item.liveRevisionId===product.liveRevisionId)
  await publish()
  const response=page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/_emdash/api'+url+'/publish')
  await page.locator('[data-confirm-action]').click()
  const confirmed=await response
  const published=(await api(url)).item
  check('reviewed version published', confirmed.status()===200 && !!confirmed.request().postDataJSON()._rev &&
    !published.draftRevisionId && published.liveRevisionId===staged.draftRevisionId, confirmed.status())
  await page.locator('[data-cl-translation] [role=alert]').waitFor({state:'hidden'})
  assert.deepEqual(published.data.categories,ordered)
  assert.deepEqual(published.data.related,related)
  const english=await fetch(origin+'/en/index.json')
  const chinese=await fetch(origin+'/index.json')
  check('Chinese remains listed, English hidden',english.ok && chinese.ok &&
    !(await english.json()).some(t=>t.code==='70') && (await chinese.json()).some(t=>t.code==='70'))
  await open('/content/news_categories/'+(await get('news_categories/website')).id)
  await status('尚未翻譯')
  const home=(await api('/content/homepages?limit=1')).items[0]
  const homepage='/content/homepages/'+home.id
  await open(homepage)
  await select('featured')
  await ready('featured')
  await picker('featured').locator('[data-cl-group]').first().getByRole('button',{name:/下移/}).click()
  const orderedHome=home.data.featured.slice()
  orderedHome.splice(0,2,orderedHome[1],orderedHome[0])
  assert.deepEqual((await put(homepage)).data.featured,orderedHome)
  await capture('featured')
  const category=(await api('/content/product_categories?limit=100')).items.find(t=>t.data.parent.length===1)
  const categoryUrl='/content/product_categories/'+category.id
  await open(categoryUrl)
  await ready('parent')
  const par=picker('parent')
  const replacement=await par.locator('[data-choice]').first().getAttribute('data-choice')
  await par.locator('[data-choice]').first().click()
  check('single parent and no self', await par.locator('[data-cl-group]').count()===1 && !await par.locator('[data-choice="'+category.translationGroup+'"]').count())
  assert.deepEqual((await put(categoryUrl)).data.parent,[replacement])
  await open('/content/products/new')
  assert(!await override.isVisible())
  assert.equal(await page.locator('[data-cl-section]').count(),5)
  await advanced.click()
  assert(await override.isVisible())
  check('terms need a saved entry',await panel.count()===0 && await picker('categories').count()===0)
  await select('packaging')
  assert.deepEqual(await visibleFields(),['specification_zh','specification_en'])
  check('new product uses native bilingual specifications',await zhSpec.isVisible() && await enSpec.isVisible())
  await status('未啟用英文')
  check('new form fallback',await page.locator('[data-cl-translation][data-source=form]').count()===1)
  const article=await get('news/article-2516'), articleUrl='/content/news/'+article.id
  await page.route('**/_emdash/api/content/news_categories?*',r=>r.fulfill({status:503,json:{success:false}}),{times:1})
  await open(articleUrl)
  const topic=page.locator('[data-cl-topics]'), choice=topic.locator('select')
  await topic.locator('[role=alert]').waitFor()
  check('topic read failure keeps selection',await choice.isDisabled()&&await choice.inputValue()==='shipping')
  await topic.getByRole('button',{name:'重新讀取'}).click()
  await choice.locator('option[value=shipping]:not(:disabled)').waitFor({state:'attached'})
  check('legacy hidden and read unchanged',!await page.locator('[data-editorial-field=topics]').isVisible() && await choice.inputValue()==='shipping')
  await capture('topic')
  await choice.selectOption('-')
  const news=await put(articleUrl)
  assert.deepEqual(news.data.topics,article.data.topics)
  check('unclassified leaves live and existing draft intact',news.data.topic_key==='-' && news.liveRevisionId===article.liveRevisionId && pending===(await api('/content/news/article-2729'))._rev)
  check('no browser exception',out.issues.length===0)
  out.passed=true
} catch(e) {
  out.error=e.message.slice(0,550)
  if(page) await capture('failure').catch(()=>{})
  throw e
} finally {
  await browser?.close()
  await api('/auth/logout','POST',{}).catch(()=>{})
  await server.close()
  out.finished=new Date()
  save()
}
