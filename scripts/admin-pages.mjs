// Destructive cases run exclusively against a newly copied local project.
import assert from 'node:assert/strict'
import {allowsEnglish} from '../src/locale/rules.mjs'
import {startFour} from './four-lab.mjs'
import {localBrowser,adminPage} from './browser.mjs'
import {seedMenus} from './nav4b-seed.mjs'

const {api,origin,server,project}=await startFour('ui',4769)
const {browser,page}=await localBrowser(origin)
const admin='/_emdash/admin'
const errors=[]
const view=width=>page.setViewportSize({width,height:930})
const field=k=>page.locator('[id="field-'+k+'"]')
const tab=k=>page.locator('[data-cl-section="'+k+'"]').click()
const language=page.locator('.cl-language select')
const shot=async name=>{
  await page.waitForTimeout(200)
  await page.screenshot({path:'evidence/4d/'+project.id+'-pages-'+name+'.png',animations:'disabled'})
}
const open=async path=>{
  await page.goto(admin+path+'?locale=zh-TW')
  await page.locator('[data-cl-translation][data-compared=true]').waitFor({state:'attached'})
}
const save=async path=>{
  const response=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname.endsWith(path))
  await page.keyboard.press('Control+s')
  assert.equal((await response).status(),200)
  return (await api(path)).item.data
}
const publish=async(path,data)=>{
  const current=await api(path)
  const revision=data?await api(path,'PUT',{_rev:current._rev,data}):current
  await api(path+'/publish','POST',{_rev:revision._rev})
}
page.on('pageerror',e=>errors.push(e.message))
page.on('dialog',d=>d.accept())
console.log(project.id)
try{
  await seedMenus(api)
  await api('/auth/me','POST',{action:'dismissWelcome'})
  const base=(await api('/content/homepages/home')).item
  const home='/content/homepages/'+base.id
  const pages='/content/site_pages/'+(await api('/content/site_pages/pages')).item.id
  const settings=(await api('/content/site_settings/global')).item.data
  const products=async()=>{
    const result=[]
    let cursor
    do{
      const next=await api('/content/products?status=published&limit=100'+(cursor?'&cursor='+encodeURIComponent(cursor):''))
      result.push(...next.items)
      cursor=next.nextCursor
    }while(cursor)
    return result
  }
  const original=await products()
  const rank=items=>items.map(p=>[p.id,p.data.rank])
  const initial=base.data
  await adminPage(page)
  const link=page.locator('.emdash-sidebar a[href="'+admin+'/content/homepages"]').first()
  const start=await page.evaluate(()=>performance.timeOrigin)
  await link.click()
  await tab('about')
  const len=await page.evaluate(()=>history.length)
  await link.click()
  await page.waitForTimeout(380)
  assert.equal(new URL(page.url()).pathname,admin+home)
  assert.deepEqual(await page.evaluate(()=>[performance.timeOrigin,history.length]),[start,len])
  assert(await field('about_1_zh').isVisible())
  await page.goBack()
  await page.waitForURL('**/_emdash/admin')
  await page.goto(admin+'/content/homepages')
  await page.locator('main table tbody tr').first().waitFor()
  assert.equal(new URL(page.url()).pathname,admin+'/content/homepages')
  await open('/content/homepages/new')
  assert.equal(new URL(page.url()).pathname,admin+home)
  assert.equal(await page.locator('[data-cl-published]').count(),0)
  assert.equal(await page.locator('[data-cl-section]').count(),6)
  assert(await field('title_zh').isHidden())
  console.log('Home shortcut, history and legacy URL OK')
  for(const width of [1680,390,1024,1025]){
    await view(width)
    await language.selectOption('zh')
    await field('heading_zh').fill('主標測試'+width)
    await language.selectOption('en')
    await field('heading_en').fill('Heading '+width)
    for(const key of ['slides','about','services','featured','regions','basic']){
      await tab(key)
      assert.equal(await language.inputValue(),'en')
      const canvas=page.locator('[data-emdash-editor-canvas]')
      assert(await canvas.evaluate(e=>e.scrollWidth<=e.clientWidth+1),key+' '+width)
      if(width===1680||width===390)await shot(key+'-'+width)
      for(const title of await page.locator('#cl-product-fields label:visible').allTextContents())
        assert.doesNotMatch(title,/^(中文|英文)｜/)
      if(key==='regions'){
        assert.equal(await page.locator('[data-cl-item=regions] button:visible,[data-cl-item=regions] .cursor-grab:visible').count(),0)
        assert(await field('regions.1.short_en').isHidden())
        assert(await field('regions.0.description_en').isHidden())
        await field('regions.2.description_en').fill('Southern branch '+width)
        await page.locator('.cl-contact:visible').getByText(settings.address_en,{exact:true}).waitFor()
      }
      if(key==='services'){
        assert.equal(await page.locator('.cl-service svg:visible').count(),4)
        assert.equal(await page.locator('[data-cl-item=services] button:visible').count(),0)
        assert(await field('services.0.title_zh').isHidden())
        assert(await field('services.0.title_en').isVisible())
      }
    }
    assert.equal(await field('heading_en').inputValue(),'Heading '+width)
    await language.selectOption('zh')
    assert.equal(await field('heading_zh').inputValue(),'主標測試'+width)
  }
  await field('heading_zh').fill('')
  await language.selectOption('en')
  // Use Kumo's keyboard navigation to reach the last tab outside the strip.
  await page.locator('#cl-tab-basic').focus()
  await page.keyboard.press('End')
  await page.locator('#cl-tab-regions[aria-selected=true]').waitFor()
  const invalid=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname.endsWith(home))
  await page.keyboard.press('Control+s')
  assert.equal((await invalid).status(),400)
  await page.waitForFunction(()=>document.activeElement.id==='field-heading_zh')
  assert.equal(await language.inputValue(),'zh')
  await field('heading_zh').fill('主標測試1025')
  console.log('Bilingual form state, required field, regions and services OK')
  await view(1440)
  await tab('slides')
  const slides=page.locator('[data-cl-item=slides]')
  const add=page.locator('[data-editorial-field=slides]').getByText('新增項目',{exact:true})
  assert.equal(await slides.count(),5)
  assert(await add.isHidden()||await add.isDisabled())
  await slides.last().locator('button').click()
  await add.click()
  await slides.nth(4).waitFor()
  await page.waitForFunction(()=>document.querySelectorAll('[data-cl-item=slides] .cl-item-title')[4]?.textContent==='夥伴洽談')
  while(await slides.count()>1){
    const n=await slides.count()
    await slides.last().locator('button').click()
    await slides.nth(n-1).waitFor({state:'detached'})
  }
  assert(await slides.first().locator('button').isHidden())
  const desktop=field('slides.0.desktop'),mobile=field('slides.0.mobile')
  if(!await desktop.isVisible())await slides.first().locator('.cl-caption').click()
  assert(await desktop.locator('button').last().isHidden())
  const src=await desktop.locator('img').getAttribute('src')
  await desktop.locator('button').first().click()
  await page.locator('[role=dialog]:visible').first().waitFor()
  await page.keyboard.press('Escape')
  await page.locator('[role=dialog]:visible').first().waitFor({state:'hidden'})
  assert.equal(await desktop.locator('img').getAttribute('src'),src)
  await mobile.locator('button').last().click()
  await mobile.locator('.cl-portrait').waitFor()
  assert((await mobile.locator('img').getAttribute('src')).endsWith(src))
  await shot('portrait')
  console.log('Slide limit, last desktop, cancellation and portrait OK')
  await tab('featured')
  const picker=page.locator('[data-cl-picker=featured]')
  const rows=picker.locator('li')
  await picker.getByText('＋ 加入商品').click()
  const search=picker.getByRole('searchbox'),checks=picker.locator('[data-choice]')
  await checks.first().waitFor()
  const ids=await checks.evaluateAll(all=>all.slice(0,3).map(el=>el.dataset.choice))
  await search.fill('no match xyz')
  assert.equal(await checks.count(),0)
  await search.fill('')
  for(const id of ids)await picker.locator('[data-choice="'+id+'"]').check()
  await picker.getByText('加入精選').click()
  assert.equal(await rows.count(),11)
  await rows.last().locator('.rank-number').click()
  await picker.locator('.rank-panel:popover-open').getByText('移至最前').click()
  await rows.last().getByText('移除').click()
  const selected=[ids[2],...initial.featured,ids[0]]
  const saved=await save(home)
  assert.deepEqual(saved.featured,selected)
  assert.deepEqual(saved.services,initial.services)
  assert.equal(saved.regions[2].short_zh,initial.regions[2].short_zh)
  assert.equal(saved.title_zh,initial.title_zh)
  assert.equal(saved.slides.length,1)
  assert.equal(saved.slides[0].desktop.id,initial.slides[0].desktop.id)
  assert(!saved.slides[0].mobile)
  await open(home)
  await tab('featured')
  assert.equal(await rows.count(),10)
  await shot('featured')
  await publish(home)
  assert.deepEqual(rank(await products()),rank(original))
  console.log('Multiple selection, moving, removing, draft, publish and product ranks OK')
  const visible=selected.map(group=>original.find(p=>p.translationGroup===group))
  const checkCards=async lang=>{
    const expected=visible.filter(p=>lang==='zh'||allowsEnglish('products',p.liveData||p.data))
    const labels=await page.locator('.pd-pack').evaluateAll(nodes=>nodes.map(e=>e.getAttribute('aria-label')))
    assert.equal(labels.length,expected.length)
    expected.forEach((p,i)=>assert(labels[i].endsWith((p.liveData||p.data)['title_'+lang].trim().replace(/\s+/g,' '))))
  }
  await page.goto('/')
  await checkCards('zh')
  assert.equal(await page.locator('.pd-pack').count(),10)
  assert.equal(await page.locator('.consultation picture').count(),1)
  assert(await page.locator('.photo-controls').isHidden())
  assert.equal(await page.locator('.consultation source').getAttribute('data-original'),src)
  for(const width of [1440,390]){
    await view(width)
    await page.goto('/en/')
    await checkCards('en')
    await page.locator('#cities button').nth(2).click()
    await page.locator('#branch p').getByText('Southern branch 1025').waitFor()
    await shot('en-'+width)
  }
  for(const count of [0,1,8,10]){
    await publish(home,{featured:selected.slice(0,count),slides:initial.slides.slice(0,count===0?2:5)})
    await page.goto('/')
    assert.equal(await page.locator('.pd-slot').count(),count)
    assert.equal(await page.locator('.pd-pack').count(),count)
    if(count===10){
      const next=page.locator('.pd-turn[data-step="1"]')
      const links=new Set()
      for(let i=0;i<count;i++){
        await page.waitForFunction(i=>document.querySelectorAll('.pd-slot')[i]?.querySelector('a'),i)
        links.add(await page.locator('.pd-slot a').getAttribute('href'))
        if(i+1<count)await next.click()
      }
      assert.equal(links.size,count)
    }
    assert.equal(await page.locator('.consultation picture').count(),count===0?2:5)
    assert(await page.locator('.photo-controls').isVisible())
  }
  for(const slides of [[],[{scene:'family',desktop:null}]]){
    await assert.rejects(publish(home,{slides}),/422.*HOME_SLIDES/)
  }
  await publish(home,{slides:initial.slides})
  console.log('Front 0/1/8/10, bilingual branches and invalid image rejection OK')
  for(const width of [1680,390]){
    await view(width)
    await open(pages)
    for(const lang of ['zh','en']){
      await tab('basic')
      await language.selectOption(lang)
      const info=page.locator('.cl-contact')
      for(const text of [settings.phone,settings.email,lang==='en'?settings.address_en:settings.address])
        await info.getByText(text,{exact:true}).waitFor()
      assert.equal(await info.locator('a,input,textarea').count(),0)
      await field('title_'+lang).fill('Contact '+lang+' '+width)
      await tab('privacy')
      const body=page.locator('.ProseMirror:visible')
      assert(await body.evaluate(e=>e.getBoundingClientRect().right>=document.querySelector('#cl-product-fields').getBoundingClientRect().right-8))
      await body.click()
      await page.keyboard.press('Control+End')
      await page.keyboard.insertText(' Policy '+lang+' '+width)
      await shot('policy-'+lang+width)
    }
    const data=await save(pages)
    for(const lang of ['zh','en']){
      assert.equal(data['title_'+lang],'Contact '+lang+' '+width)
      assert(JSON.stringify(data['privacy_body_'+lang]).includes('Policy '+lang+' '+width))
    }
    await open(pages)
    await tab('privacy')
    assert((await page.locator('.ProseMirror:visible').innerText()).includes('Policy zh '+width))
    await publish(pages)
    for(const [route,lang] of [['/privacy-policy/','zh'],['/en/privacy/','en']]){
      await page.goto(route)
      assert((await page.locator('main:visible').innerText()).includes('Policy '+lang+' '+width))
    }
  }
  assert.deepEqual(errors,[])
  console.log('Read-only contact, rich text, bilingual draft and front OK')
}catch(e){
  await shot('failure').catch(()=>{})
  throw e
}finally{
  await browser.close()
  await server.close()
}
