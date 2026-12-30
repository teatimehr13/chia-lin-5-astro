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
  const product=await get('products/product-70')
  const url='/content/products/'+product.id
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
  await ready('categories')
  check('four basic fields, eight tabs, official draft',await page.locator('[data-editorial-field]:visible').count()===4 &&
    await page.locator('[data-cl-section]').count()===8 && await page.locator('[data-cl-translation][data-source=editorDraft]').count()===1)
  await page.locator('[data-cl-review]').click()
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
  const cat=picker('categories')
  const first=cat.locator('[data-choice]').first()
  const nextCategory=await first.getAttribute('data-choice')
  await first.click()
  await cat.locator('[data-cl-group]').last().getByRole('button',{name:/上移/}).click()
  const ordered=[...product.data.categories,nextCategory]
  ordered.splice(ordered.length-2,0,ordered.pop())
  await select('related')
  await ready('related')
  const rel=picker('related')
  const count=await rel.locator('[data-choice]').count()
  check('over 100 products, no self', count>100 && !await rel.locator('[data-choice="'+product.translationGroup+'"]').count(),count)
  const available=rel.locator('[data-choice]')
  const item=await available.last().getAttribute('data-choice')
  const code=(await available.last().innerText()).split(' · ')[0]
  await rel.locator('input').fill(code)
  await rel.locator('[data-choice="'+item+'"]').click()
  check('search and no duplicate', !await rel.locator('[data-choice="'+item+'"]').count())
  await rel.locator('input').fill('')
  await capture('related')
  const saved=await put(url)
  assert.deepEqual(saved.data.related,[...product.data.related,item])
  assert.deepEqual(saved.data.categories,ordered)
  check('ordered categories + related, unchanged live',saved.liveRevisionId===product.liveRevisionId)
  await rel.locator('[data-cl-group]').last().getByRole('button',{name:/移除/}).click()
  assert.deepEqual((await put(url)).data.related,product.data.related)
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
  await ready('categories')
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
