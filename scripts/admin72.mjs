import assert from 'node:assert/strict'
import {startFour} from './four-lab.mjs'
import {seedMenus} from './nav4b-seed.mjs'
import {adminPage,localBrowser} from './browser.mjs'

const {api,origin,server,project}=await startFour('ui',4671)
const {browser,page}=await localBrowser(origin)
const admin='/_emdash/admin/content/'
const shots='evidence/4d/admin-'+project.id
const errors=[]
const tab=key=>page.locator('[data-cl-section="'+key+'"]').click()
const shot=async name=>page.screenshot({path:shots+'-'+name+'.png',animations:'disabled'})
page.on('pageerror',e=>errors.push(e.message.slice(0,140)))
page.on('console',m=>{if(m.type()==='error')console.log('console',m.text().slice(0,160))})
try {
  await seedMenus(api)
  await api('/auth/me','POST',{action:'dismissWelcome'})
  const original=await api('/content/site_settings/global')
  const path='/content/site_settings/'+original.item.id
  await adminPage(page)
  await page.goto(admin+'site_settings')
  await page.locator('[data-cl-translation][data-compared=true]').waitFor()
  const checkImages=()=>page.waitForFunction(()=>{
    const images=document.querySelectorAll('[data-cl-default-image]')
    return images.length===3 && [...images].every(i=>i.complete && i.naturalWidth)
  })
  await checkImages()
  assert.equal(await page.locator('[data-cl-restore]').count(),0)
  assert.equal(await page.locator('[data-emdash-editor-bar] a[href$="/site_settings"]:visible').count(),0)
  await shot('basic')
  await page.getByText('預覽效果',{exact:true}).click()
  await page.locator('[data-cl-preview]').getByText('分享連結').waitFor()
  await page.waitForFunction(()=>document.querySelector('[data-cl-preview] div img')?.naturalWidth>0)
  await page.locator('[data-cl-preview]').getByText('關閉',{exact:true}).click()
  const logo=page.locator('[data-editorial-field=logo]')
  await logo.locator('[data-cl-default-image]').click()
  const picker=page.locator('[role=dialog]:visible,dialog[open]').last()
  await picker.locator('img').nth(1).click()
  await picker.getByRole('button',{name:'選取',exact:true}).click()
  await logo.locator('[data-cl-restore]').click()
  await checkImages()
  assert.equal(await page.locator('[data-cl-restore]').count(),0)
  assert.deepEqual(await page.locator('[data-cl-section]').allTextContents(),['基本設定','聯絡資訊','頁尾設定'])
  const inherited=new Map()
  for(const key of ['title_en','intro_en','intro_zh','footer_en','footer_zh']){
    if (key==='footer_en') await tab('footer')
    const field=page.locator('#field-'+key)
    const value=await field.inputValue()
    assert(value.trim(),key)
    inherited.set(field,value)
    await field.press('Control+End')
    await page.keyboard.type(' 2026')
    assert.equal(await field.inputValue(),value+' 2026')
  }
  await page.getByText('重設',{exact:true}).click()
  await tab('basic')
  for(const [field,value] of inherited) assert.equal(await field.inputValue(),value)
  await page.locator('#field-title_en').fill('Test company')
  await page.locator('#field-intro_en').fill('Test intro')
  await tab('contact')
  assert(await page.locator('textarea#field-address_en').evaluate(el=>el.clientWidth>0 && el.scrollWidth<=el.clientWidth+1 && el.scrollHeight<=el.clientHeight+1))
  assert(!await page.locator('#field-fax').isVisible())
  await tab('footer')
  await page.locator('#field-footer_menu').selectOption('header')
  await page.locator('#field-footer_en').fill('Test footer')
  await page.getByText('新增社群連結',{exact:true}).click()
  await page.getByLabel('社群網址 1').fill('https://example.org/social')
  await shot('footer')
  await page.setViewportSize({width:390,height:844})
  await shot('mobile-footer')
  assert(await page.locator('[data-emdash-editor-canvas]').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  await page.getByText('預覽效果',{exact:true}).click()
  const dialog=page.locator('[data-cl-preview]')
  await dialog.getByText('English',{exact:true}).click()
  await dialog.getByText('Test footer',{exact:true}).waitFor()
  assert.equal(await dialog.getByText('分享連結').count(),0)
  await dialog.evaluate(el=>{el.scrollTop=el.scrollHeight})
  assert.equal(await dialog.locator('[aria-pressed=true]').innerText(),'English')
  assert(await dialog.locator('header').evaluate(el=>el.getBoundingClientRect().top>=0))
  await dialog.getByText('關閉',{exact:true}).click()
  await page.setViewportSize({width:1440,height:900})
  const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/_emdash/api'+path)
  await page.keyboard.press('Control+s')
  const result=await saved
  if (!result.ok()) console.log((await result.json()).error)
  assert.equal(result.status(),200)
  const draft=await api(path)
  assert.deepEqual(draft.item.data.navigation,original.item.data.navigation)
  assert.equal(draft.item.data.fax,original.item.data.fax)
  assert.equal(draft.item.data.social[0].platform,'Facebook')
  const home=async()=> {
    const res=await fetch(origin+'/en/')
    const html=await res.text()
    assert.equal(res.status,200,html.slice(0,140))
    return html
  }
  assert(!(await home()).includes('Test company'))
  await api(path+'/publish','POST',{_rev:draft._rev})
  const html=await home()
  for (const check of ['Test company','Test intro','Test footer','https://example.org/social','footer-pages']) assert(html.includes(check),check)
  console.log('native settings draft, reset, preview and publication OK')
  await page.goto('/')
  await shot('home')
  const publish=async data=>{
    const current=await api(path)
    const update=await api(path,'PUT',{data,_rev:current._rev})
    await api(path+'/publish','POST',{_rev:update._rev})
  }
  for(const lang of ['zh','en']){
    const name='footer-'+lang
    await api('/menus','POST',{name,label:'Footer '+lang,locale:'zh-TW'})
    for (const [i,customUrl] of ['#contact','/privacy-policy/','#news'].entries())
      await api('/menus/'+name+'/items','POST',{type:'custom',label:'Foot '+lang+i,customUrl,sortOrder:i})
  }
  await page.goto(admin+'site_settings')
  await page.locator('[data-cl-translation][data-compared=true]').waitFor()
  await tab('footer')
  await page.locator('#field-footer_menu').selectOption('dedicated')
  await page.getByText('預覽效果',{exact:true}).click()
  for(const lang of ['zh','en']){
    if (lang==='en') await dialog.getByText('English',{exact:true}).click()
    await dialog.getByText('Foot '+lang+'2',{exact:false}).waitFor()
    assert(!(await dialog.innerText()).includes('Foot '+lang+'1'))
  }
  await dialog.getByText('關閉',{exact:true}).click()
  await page.locator('#field-footer_menu').selectOption('header')
  await page.goto('/')
  console.log('B07 B08 bilingual preview and default icon OK')
  const photo=(await api('/content/products/product-70')).item.data.photo
  assert(photo?.id)
  await publish({footer_menu:'dedicated',social:[{platform:'LINE',url:'https://example.org/line'},{platform:'X',url:''}],favicon:photo,share_image:photo})
  for (const lang of ['zh','en']){
    await page.goto(lang==='en'?'/en/':'/')
    await page.locator('#footer .footer-pages').waitFor()
    assert.deepEqual(await page.locator('#footer .footer-pages a').allTextContents(),['Foot '+lang+'0','Foot '+lang+'2'])
    assert.equal(await page.locator('#footer .footer-social a').count(),1)
    assert.equal(await page.locator('#footer a[href*="privacy"]').count(),1)
    const icon=await page.locator('link[rel=icon]').getAttribute('href')
    assert(icon.startsWith('/_emdash/api/media/file/'))
    assert((await page.locator('meta[property="og:image"]').getAttribute('content')).endsWith(icon))
    await page.locator('#footer').scrollIntoViewIfNeeded()
    await page.waitForFunction(()=> {
      const el=document.querySelector('#footer > div:last-child')
      return el && Number(getComputedStyle(el).opacity)>.99
    })
    await shot('published-'+lang)
  }
  await publish({footer_menu:'off',social:[]})
  assert(!(await home()).includes('<nav class="footer-pages"'))
  console.log('bilingual footer, sharing, social and menu modes OK')
  for(const name of ['news_categories','product_categories']) {
    await page.goto(admin+name)
    await page.locator('#chia-order').waitFor()
    if(name==='product_categories'){
      const tree=page.locator('[data-cl-tree]')
      await tree.locator('tbody tr').first().waitFor()
      for (const width of [1080,1081,1440,1920]) {
        await page.setViewportSize({width,height:960})
        const [total,first]=await tree.locator('table').evaluate(t=>[t.clientWidth,t.rows[0].cells[0].offsetWidth])
        console.log('B06',width,total,first)
        assert(Math.abs(first-Math.max(300,Math.min(425,total*.34)))<=2)
      }
      await shot('tree')
      const qty=await tree.locator('tbody td:nth-child(3)').evaluateAll(cells=>cells.reduce((a,c)=>a+Number(c.textContent),0))
      console.log('direct product assignments',qty)
      assert.equal(qty,277)
      const rows=tree.locator('tbody tr')
      const count=await rows.count()
      assert.equal(count,44)
      await tree.locator('th button').click()
      assert(await rows.count()<count)
      await tree.locator('th button').click()
      assert.equal(await rows.count(),count)
      await page.locator('[data-cl-list] > input').fill('OTC')
      assert(await rows.count()<count)
    }
    await page.locator('#chia-order').click()
    await page.locator('[data-cl-order] [data-slug]').first().waitFor()
    await page.getByRole('button',{name:'取消',exact:true}).click()
    await page.locator('#chia-order').waitFor()
  }
  assert.equal(await page.locator('[data-cl-list] > input').inputValue(),'OTC')
  await page.setViewportSize({width:390,height:844})
  await shot('mobile')
  await page.setViewportSize({width:1400,height:900})
  await page.locator('[data-cl-tree] tbody a').first().click()
  await page.locator('[data-cl-picker=parent] select:enabled').waitFor()
  await shot('category')
  assert.deepEqual(await page.locator('[data-editorial-field]:visible').evaluateAll(els=>els.map(el=>el.dataset.editorialField)),['title_zh','title_en','parent'])
  assert.deepEqual(errors,[])
  console.log('inline sort, hierarchy and search return OK')
} catch(e) {
  console.log(errors,(await page.locator('main').innerText({timeout:2000}).catch(()=>'' )).slice(-400))
  await shot('fail')
  throw e
} finally {
  await browser.close()
  await server.close()
}
