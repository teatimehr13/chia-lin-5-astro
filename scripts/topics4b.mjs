// Run only against disposable Phase 4B copies, including the Chrome session.
import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {startFour} from './four-lab.mjs'
import {adminPage, localBrowser} from './browser.mjs'
import {compareRank} from '../src/sorting/rank.ts'

const folder = 'evidence/4b/topics/'
const report = { start:new Date(), checks:[], captures:[], writes:[], diagnostics:[], passed:false }
const {origin,project,api,server} = await startFour('topics',4612)
assert.equal(origin,'http://localhost:4612')
report.lab = project.id
const articles = '/content/news', categories = '/content/news_categories'
const list = async path => (await api(path + '?limit=100')).items
const check = (name, ok, details = {}) => {
  report.checks.push({name, ok:!!ok, ...details})
  writeFileSync(folder+'run.json',JSON.stringify(report,null,2)+'\n')
  console.log(name, !!ok, details)
  assert.ok(ok, name)
}
const monitor = tab => {
  tab.setDefaultTimeout(15000)
  tab.on('response',r => {
    const path = new URL(r.url()).pathname, method = r.request().method(), status = r.status()
    if (method !== 'GET' && /^\/_emdash\/api\/content\/news/.test(path) && !path.endsWith('/lock'))
      report.writes.push({method,path,status})
    if (status >= 400) report.diagnostics.push({http:status,method,path})
  })
  tab.on('pageerror',e => report.diagnostics.push({error:e.message.split('?')[0].slice(0,200)}))
  tab.on('console',m => {
    if (m.type() === 'error') report.diagnostics.push({console:m.text().split('?')[0].slice(0,200)})
  })
  tab.on('requestfailed',r => {
    const error = r.failure()?.errorText
    if (error !== 'net::ERR_ABORTED') report.diagnostics.push({path:new URL(r.url()).pathname,error})
  })
}
const capture = async (tab, name) => {
  await tab.evaluate(()=>document.fonts.ready)
  await tab.screenshot({path:folder+name+'.png',animations:'disabled',maskColor:'#e8edf1',mask:[tab.getByText(/^(?:Dev Admin|dev@emdash\.local)$/)]})
  report.captures.push(name+'.png')
}
let browser, page, guest, context
const picker = () => page.locator('[data-cl-topics] select')
const field = name => page.locator('#field-'+name)
const response = (method,path) => page.waitForResponse(r => r.request().method() === method &&
  new URL(r.url()).pathname === '/_emdash/api'+path,{timeout:30000})
const open = async path => {
  const locked = path.endsWith('/new') ? null : response('POST',path+'/lock')
  await page.goto('/_emdash/admin'+path+'?locale=zh-TW')
  if (locked) assert.ok((await locked).ok())
  await field('title_zh').waitFor()
  if (path.startsWith(articles+'/')) await page.locator('[data-cl-topics] select:enabled option[value="shipping"]').waitFor({state:'attached'})
}
try {
  mkdirSync(folder,{recursive:true})
  const news = await list(articles), terms = await list(categories)
  check('prepared snapshot',news.length === 6 && terms.length === 4 && news.filter(n=>n.draftRevisionId).length === 1)
  await api('/auth/me','POST',{action:'dismissWelcome'})
  ;({browser,page,context} = await localBrowser(origin))
  report.browser = browser.version()
  monitor(page)
  await adminPage(page)
  guest = await browser.newPage({baseURL:origin,locale:'zh-TW',viewport:{width:1440,height:960}})
  await guest.route('**/*',r=>new URL(r.request().url()).origin===origin ? r.continue() : r.abort())
  monitor(guest)
  const zh='/news/', en='/en/latest-news/'
  const article = news.find(n=>n.slug==='article-2516')
  const path = articles+'/'+article.id
  const original = await api(path)
  const originalDraft = news.find(n=>n.draftRevisionId)
  const draftBefore = await api(articles+'/'+originalDraft.id)
  const sorted = terms.map(t=>({slug:t.slug,...t.data})).sort(compareRank)
  await open(path)
  const selected = () => picker().inputValue()
  const values = () => picker().locator('option').evaluateAll(all=>all.map(x=>x.value))
  assert.deepEqual(await values(),['-',...sorted.map(t=>t.slug)])
  check('one native select, sorted published choices, untouched original key',
    await selected()==='shipping' && await page.locator('[data-cl-topics]').getAttribute('data-raw')==='' && await field('topic_key').evaluate(n=>n.tagName==='SELECT') &&
    !await picker().evaluate(n=>n.multiple) && !await page.locator('[data-editorial-field="topics"]').isVisible() &&
    report.writes.length===0 && (await api(path))._rev===original._rev,{slug:article.slug,choices:await values()})
  await capture(page,'article')
  const live = async (url,status=200) => {
    const r=await guest.goto(url,{waitUntil:'domcontentloaded',timeout:35000})
    assert.equal(r.status(),status,url)
    if (status===200) await guest.locator('#newsroom:not([hidden])').waitFor()
  }
  const seo = async (url,alt='') => {
    const current = await guest.locator('link[rel=canonical]').getAttribute('href')
    assert.equal(current,origin+url)
    assert.equal(await guest.locator('meta[property="og:url"]').getAttribute('content'),current)
    const lang=url.startsWith('/en/')?'zh-TW':'en'
    const alternate=guest.locator('link[hreflang="'+lang+'"]')
    const toggle=guest.locator('#mast a.lang')
    if (alt) {
      assert.equal(await alternate.getAttribute('href'),origin+alt)
      assert.equal(await toggle.getAttribute('href'),alt)
    } else {
      assert.equal(await alternate.count(),0)
      assert.equal(await toggle.count(),0)
    }
  }
  const rows=guest.locator('#newsroom .nr-story')
  const target=rows.filter({hasText:article.data.title_zh})
  const shipping=zh+'category/shipping/'
  await live(shipping)
  await seo(shipping)
  check('Chinese-only source category',await target.count()===1 && await rows.count()===3)
  await capture(guest,'shipping')
  const incoming = context.waitForEvent('page')
  await page.locator('[data-cl-topics] a').click()
  const adminArticle=page
  page=await incoming
  monitor(page)
  await page.locator('#chia-order').waitFor()
  await page.getByText('出貨公告',{exact:true}).first().waitFor()
  check('management link and shared sorting',new URL(page.url()).pathname.endsWith(categories) &&
    (await page.locator('#chia-order').getAttribute('href')).endsWith('collection=news_categories'))
  await capture(page,'list')
  await page.locator('a[href*="news_categories/new"]').first().click()
  await field('title_zh').fill('活動消息')
  await field('title_en').fill('Events')
  await field('rank').fill('0')
  await page.getByLabel('代稱',{exact:true}).fill('events')
  await capture(page,'add')
  const create = response('POST',categories)
  await page.getByRole('button',{name:'儲存草稿',exact:true}).click()
  const created = await create
  assert.equal(created.status(),201,(await created.text()).slice(0,180))
  const term=(await created.json()).data.item
  const termPath=categories+'/'+term.id
  const termZh=zh+'category/'+encodeURIComponent(term.slug)+'/',termEn=en+'category/'+encodeURIComponent(term.slug)+'/'
  await page.waitForURL(url=>url.pathname.endsWith(termPath))
  await live(zh)
  check('create as draft, hidden in public filters',term.slug==='events' && term.status==='draft' &&
    await guest.locator('.nr-filters a[href="'+termZh+'"]').count()===0)
  const save = async path => {
    const result=response('PUT',path)
    await page.keyboard.press('Control+s')
    const r=await result
    assert.ok(r.ok(),(await r.text()).slice(0,240))
    return (await api(path)).item
  }
  const publish = async path => {
    await page.getByRole('button',{name:/^(立即發佈|發佈變更|Publish changes|Publish now)$/}).first().click()
    const result=response('POST',path+'/publish')
    await page.locator('[data-confirm-action]').click()
    const r=await result
    assert.ok(r.ok(),(await r.text()).slice(0,240))
    const after=(await api(path)).item
    assert.equal(after.status,'published')
    assert.ok(!after.draftRevisionId)
    return after
  }
  const trash = async (why,expected) => {
    await open(termPath)
    await page.locator('[data-testid="content-trash-actions"] button').first().click()
    const result=response('DELETE',termPath)
    await page.locator('[data-confirm-action]').click()
    const r=await result
    assert.equal(r.status(),expected)
    let code
    if(expected===409) {
      code=(await r.json()).error.code
      assert.equal(code,'TOPIC_IN_USE')
      assert.equal((await api(termPath)).item.status,'published')
      if (why==='draft') {
        await page.getByText(/文章、草稿或回收桶/).first().waitFor()
        await capture(page,'protected')
      }
    } else {
      // The native editor navigates after successful trash. Verify persisted state.
      await page.waitForURL(url=>url.pathname.endsWith(categories))
      assert.ok(!(await list(categories)).some(t=>t.id===term.id))
    }
    check('trash '+why,true,{status:r.status(),code})
  }
  await publish(termPath)
  await live(termZh)
  await seo(termZh,termEn)
  const filters=guest.locator('.nr-filters a')
  check('category publish and zero before ten',await filters.nth(1).innerText()==='活動消息' &&
    await guest.locator('.nr-filters a[aria-current]').innerText()==='活動消息')
  await open(termPath)
  await field('title_zh').fill('活動快訊')
  await field('title_en').fill('Event updates')
  const revision = await save(termPath)
  await live(termZh)
  check('category draft isolated',revision.liveData?.title_zh==='活動消息'&&revision.data.title_zh==='活動快訊'&&
    await guest.locator('.nr-filters a[aria-current]').innerText()==='活動消息' && !(await guest.title()).includes('活動快訊'))
  const adminCategory=page
  page=adminArticle
  await page.bringToFront()
  await open(articles+'/new')
  check('new article defaults to unclassified, picker reads published name',await selected()==='-' &&
    await picker().locator('option[value="events"]').innerText()==='活動消息' && await page.locator('[data-cl-topics]').getAttribute('data-raw')==='' && await field('topic_key').evaluate(n=>n.tagName==='SELECT'))
  page=adminCategory
  await page.bringToFront()
  await publish(termPath)
  await live(termEn)
  await seo(termEn,termZh)
  check('English category change published',(await guest.title()).includes('Event updates'))
  page=adminArticle
  await page.bringToFront()
  await open(path)
  assert.equal(await picker().locator('option[value="events"]').innerText(),'活動快訊')
  await picker().selectOption('events')
  let saved=await save(path)
  assert.deepEqual(saved.data.topics,original.item.data.topics)
  await live(shipping)
  check('article draft saved while shipping still live',saved.data.topic_key==='events'&&
    !!saved.draftRevisionId&&saved.liveRevisionId===original.item.liveRevisionId&&await target.count()===1)
  await capture(page,'assigned-draft')
  await live(termZh)
  assert.equal(await rows.count(),0)
  page=adminCategory
  await trash('draft',409)
  page=adminArticle
  await open(path)
  assert.equal(await selected(),'events')
  saved=await publish(path)
  await live(termZh)
  check('article publish replaces single public category',saved.data.topic_key==='events'&&await target.count()===1&&
    await target.locator('.nr-tag').innerText()==='活動快訊')
  await capture(guest,'assigned')
  await live(shipping)
  assert.equal(await target.count(),0)
  await open(path)
  await picker().selectOption('-')
  saved=await save(path)
  await live(termZh)
  check('explicit removal saved as a draft only',saved.data.topic_key==='-'&&saved.liveData?.topic_key==='events'&&await target.count()===1)
  page=adminCategory
  await trash('live',409)
  page=adminArticle
  await open(path)
  assert.equal(await selected(),'-')
  saved=await publish(path)
  assert.deepEqual(saved.data.topics,original.item.data.topics)
  await live(zh)
  check('explicit removal retained legacy data and article without a tag',saved.data.topic_key==='-'&&
    await target.count()===1&&await target.locator('.nr-tag').count()===0)
  await capture(guest,'unclassified')
  await live(shipping)
  assert.equal(await target.count(),0)
  await live(termZh)
  assert.equal(await rows.count(),0)
  page=adminCategory
  await trash('unused',200)
  await live(termZh,404)
  await open(articles+'/new')
  assert.ok(!(await values()).includes('events'))
  const bogus=await api(path)
  await assert.rejects(api(path,'PUT',{_rev:bogus._rev,data:{topic_key:'events'}}),/409 .*TOPIC_UNAVAILABLE/)
  assert.equal((await api(path))._rev,bogus._rev)
  check('deleted choice rejected and absent from menu',true)
  async function pagination() {
    // Add five disposable articles to the one existing bilingual product story.
    for (let i=1;i<=5;i++) {
      const data={title_zh:'分類分頁測試 '+i,title_en:'Category paging '+i,english_enabled:true,
        article_date:'2026-11-0'+i+'T04:00:00.000Z',topic_key:'products'}
      const {item}=await api(articles,'POST',{slug:'paging-'+i,locale:'zh-TW',data})
      const url=articles+'/'+item.id
      const {_rev}=await api(url)
      await api(url+'/publish','POST',{_rev})
    }
    const product=zh+'category/products/', translated=en+'category/products/', query='?news_page=2'
    await live(zh+'?news_topic=products')
    await seo(product,translated)
    const keys=()=>rows.evaluateAll(all=>all.map(x=>x.dataset.item))
    const pageOne=await keys()
    check('legacy query canonical and first filtered page',pageOne.length===5 && (await guest.title()).includes('產品資訊'))
    await guest.locator('.nr-pages a').filter({hasText:/^2$/}).click()
    await guest.waitForURL(origin+product+query)
    await seo(product+query,translated+query)
    const pageTwo=await keys()
    check('filtered page two, unique articles and hreflang',pageTwo.length===1&&new Set(pageOne.concat(pageTwo)).size===6,{pageOne,pageTwo})
    await capture(guest,'page-2')
    await guest.locator('#mast a.lang').click()
    await guest.waitForURL(origin+translated+query)
    await seo(translated+query,product+query)
    check('language switch preserves filter and page',(await guest.title()).includes('Product News')&&
      await guest.locator('.nr-pages a[aria-current]').innerText()==='2'&&await rows.count()===1)
    await capture(guest,'page-2-en')
    await rows.first().click()
    await guest.locator('.nr-back').waitFor()
    assert.equal(await guest.locator('.nr-back').getAttribute('href'),translated+query)
    await guest.locator('.nr-back').click()
    await guest.waitForURL(origin+translated+query)
    await guest.locator('.nr-filters a').first().click()
    await guest.waitForURL(origin+en)
    check('story return and All news resets page',await rows.count()===5 && await guest.locator('.nr-filters a[aria-current]').innerText()==='All news')
    await live(product+'page/2/')
    await seo(product+query,translated+query)
    assert.deepEqual(await keys(),pageTwo)
    check('category path page alias has correct canonical, language pair and articles',true,
      {path:product+'page/2/',canonical:product+query,alternate:translated+query})
    await live(product+'page/3/',404)
    await live(en+'category/shipping/',404)
    await live(product+'?news_page=0',404)
    await live(zh+'?news_topic=absent',404)
    const sitemap=await fetch(origin+'/sitemap.xml').then(r=>r.text())
    const has=path=>sitemap.includes('<loc>'+origin+path+'</loc>')
    check('sitemap and 404s',has(product)&&has(translated)&&has(shipping)&&!has(en+'category/shipping/')&&!has(termZh)&&!has(termEn))
    await guest.setViewportSize({width:390,height:844})
    await live(translated)
    await seo(translated,product)
    const visibleLabel=()=>filters.first().evaluate(a=>getComputedStyle(a,'::before').content.replaceAll('"',''))
    const fits=()=>guest.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)
    check('mobile English label and page width',await visibleLabel()==='All news' && await fits(),{label:await visibleLabel()})
    await capture(guest,'mobile')
    await live(zh)
    check('mobile Chinese label and page width',await visibleLabel()==='全部' && await fits(),{label:await visibleLabel()})
    await capture(guest,'mobile-zh')
    const extra=await api(categories,'POST',{locale:'zh-TW',slug:'events-and-announcements',
      data:{title_zh:'測試活動與媒體報導',title_en:'Events and announcements'}})
    const ref=categories+'/'+extra.item.id
    await api(ref+'/publish','POST',{_rev:(await api(ref))._rev})
    await live(zh)
    const strip=guest.locator('.nr-filters')
    const widths=await strip.evaluate(n=>({strip:n.clientWidth,inside:n.scrollWidth,page:document.documentElement.scrollWidth}))
    assert.ok(widths.inside>widths.strip&&await fits())
    await filters.last().scrollIntoViewIfNeeded()
    assert.ok(await strip.evaluate(n=>n.scrollLeft>0))
    await capture(guest,'mobile-scroll')
    await filters.last().click()
    await guest.waitForURL(origin+zh+'category/events-and-announcements/')
    check('mobile overflow confined to filter strip, final category selectable',await fits(),widths)
  }
  await pagination()
  const after=await api(articles+'/'+originalDraft.id)
  check('existing draft unchanged',draftBefore._rev===after._rev && after.item.draftRevisionId===draftBefore.item.draftRevisionId,{slug:originalDraft.slug})
  assert.deepEqual(after.item.data,draftBefore.item.data)
  report.passed=true
} catch(error) {
  console.error(error)
  if (page) console.error((await page.locator('body').innerText().catch(()=>'' )).slice(-750))
  process.exitCode=1
} finally {
  await browser?.close()
  await api('/auth/logout','POST',{}).catch(()=>{})
  report.flags=server.flags()
  await server.close()
  report.end=new Date()
  report.api=api.trace.filter(r=>r.path.startsWith('/content/'))
  writeFileSync(folder+'run.json',JSON.stringify(report,null,2)+'\n')
  console.log(report.diagnostics,report.writes)
}
