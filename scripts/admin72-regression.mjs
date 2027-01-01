import assert from 'node:assert/strict'
import {startFour} from './four-lab.mjs'
import {localBrowser,adminPage} from './browser.mjs'

const {server,origin,api}=await startFour('ui',4774)
const {page,browser}=await localBrowser(origin)
const admin='/_emdash/admin/content/'
const problems=[]
page.on('pageerror',e=>problems.push(e.message))
const go=async (name,slug,field='')=>{
  const {item}=await api('/content/'+name+'/'+slug)
  await page.goto(admin+name+'/'+item.id+'?locale=zh-TW'+(field?'&field='+field:''))
  await page.locator('[data-cl-translation][data-compared=true]').waitFor({state:'attached'})
  await page.waitForTimeout(300)
  return item
}
async function save(item,status) {
  const response=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname.endsWith('/'+item.id))
  await page.keyboard.press('Control+s')
  assert.equal((await response).status(),status)
  await page.waitForTimeout(700)
}
try {
  await api('/auth/me','POST',{action:'dismissWelcome'})
  await adminPage(page)
  await page.goto(admin+'products?locale=zh-TW')
  const products=async()=>{
    await page.locator('[data-cl-products] [data-cl-category]:enabled').waitFor()
    assert.equal(await page.locator('#chia-order').count(),1)
    assert.equal(await page.locator('[data-cl-category]').count(),1)
    assert.equal(await page.locator('a[href*="/taxonomies/chia_medicine"]:visible').count(),0)
  }
  await products()
  const sidebar=async name=>{
    await page.locator('aside a[href*="/content/'+name+'"]').first().click()
    await page.waitForURL(url=>url.pathname===admin+name)
  }
  await sidebar('news')
  await page.locator('[data-cl-list=news]').waitFor()
  await sidebar('products')
  await products()
  await page.goBack()
  await page.locator('[data-cl-list=news]').waitFor()
  await page.goForward()
  await products()
  await sidebar('product_categories')
  await page.locator('[data-cl-tree] tbody tr').first().waitFor()
  await sidebar('products')
  await products()
  assert.deepEqual(problems,[])
  console.log('B04 B05 list remount, sidebar and history OK')

  for(const [width,code] of [[1500,105],[390,107]]) {
    await page.setViewportSize({width,height:width===390?844:900})
    for(const [name,slug,key] of [['site_pages','pages','privacy_body_en'],['news','article-2516','body_en'],['homepages','home','regions.2.description_en']]) {
      await go(name,slug)
      const panel=page.locator('[data-cl-translation]')
      const tab=key=>page.locator('[data-cl-section="'+key+'"]').click()
      const language=page.locator('.cl-language select')
      if (name==='homepages') {
        await tab('regions')
        await language.selectOption('zh')
        const input=page.locator('[id="field-regions.2.description_zh"]')
        const caption=page.locator('[data-cl-item=regions] .cl-caption').last()
        if (!await input.isVisible()) await caption.click()
        await input.fill('據點說明修改 '+width)
        await caption.click()
      } else {
        await tab(name==='news'?'article':'privacy')
        await language.selectOption('zh')
        const rich=page.locator('[data-editorial-field="'+key.replace(/_en$/,'_zh')+'"] .ProseMirror')
        await rich.click()
        await page.keyboard.press('Control+Home')
        await page.keyboard.insertText('修改 '+width)
      }
      const link=panel.locator('[data-cl-field="'+key+'"]').first()
      await link.waitFor()
      await tab('basic')
      if(width===390) await link.click()
      else await link.press('Enter')
      await page.waitForFunction(key=>{
        const input=document.activeElement
        const sel=getSelection()
        const rich=input.isContentEditable
        if(rich ? !sel.rangeCount || input.closest('[data-editorial-field]')?.dataset.editorialField!==key
                : input.id!=='field-'+key) return false
        const rect=(rich?sel.getRangeAt(0):input).getBoundingClientRect()
        return rect.height && input.contains(document.elementFromPoint(rect.left+1,rect.top+rect.height/2))
      },key)
    }
    console.log('B09 B14 nested field and rich text caret visible OK',width)
    const product=await go('products','product-'+code)
    const status=page.locator('[data-cl-translation]')
    assert(await status.isHidden())
    await page.locator('#field-rank').fill('907')
    await save(product,200)
    assert(await status.isHidden())
    const reloaded=await go('products','product-'+code)
    assert(await status.isHidden())
    assert.deepEqual(reloaded.data,{...product.data,rank:907})
    await page.locator('[data-cl-advanced] button').click()
    await page.locator('#field-seo_title_zh').fill('自訂搜尋標題')
    await status.getByText(/中文內容已修改/).waitFor()
    await status.locator('[data-cl-field=seo_title_en]').waitFor()
    await page.locator('#field-seo_title_zh').fill('')
    const gallery=await go('products','product-'+(code+1),'gallery')
    await page.locator('[data-editorial-field=gallery] [aria-label="移除圖片"]').first().click()
    await page.locator('[data-cl-section=packaging]').click()
    await save(gallery,400)
    await status.getByText(/尚有必填欄位未填寫/).waitFor()
    assert(await page.locator('[data-editorial-field=gallery]').isVisible())
    assert(await page.locator('[id="field-gallery.0.photo"] button').first().isVisible())
    assert.deepEqual((await api('/content/products/'+gallery.id)).item.data,gallery.data)
    console.log('B11 B12 rank, genuine SEO edit and album required field OK',width)

    await page.goto(admin+'products/new')
    await page.locator('#field-code').fill('A3-'+width)
    await page.locator('[data-cl-section=content]').click()
    await page.locator('#field-title_zh').fill('新增缺圖測試')
    await page.locator('[data-cl-section=images]').click()
    await page.locator('[data-editorial-field=gallery]').getByText('新增第一個項目').click()
    await page.locator('[data-cl-section=packaging]').click()
    const create=page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/_emdash/api/content/products')
    await page.keyboard.press('Control+s')
    const response=await create
    assert.equal(response.status(),400)
    assert.equal((await response.json()).error.details.issues[0].path,'gallery.0.photo')
    await status.getByText(/尚有必填欄位未填寫/).waitFor()
    await page.locator('[data-cl-section=images][aria-selected=true]').waitFor()
    await page.locator('[id="field-gallery.0.photo"] button').first().waitFor()
    await page.waitForFunction(()=>document.activeElement.closest('[data-editorial-field]')?.dataset.editorialField==='gallery')
    console.log('B13 new product required photo visible and focused OK',width)
  }
  const base='/content/product_categories'
  for(let i=0;i<62;i++){
    const n=String(i).padStart(3,'0')
    const entry=await api(base,'POST',{slug:'a2-'+n,locale:'zh-TW',
      data:{title_zh:'A2 分類 '+n,title_en:'A2 '+n,rank:2000+i,parent:[]}})
    await api(base+'/'+entry.item.id+'/publish','POST',{_rev:entry._rev})
  }
  for (const width of [1500,390]) {
    await page.setViewportSize({width,height:900})
    const item=await go('products','product-70')
    if(width===390)await page.getByRole('button',{name:'Show settings'}).click()
    await page.locator('[data-emdash-outside=terms] button[aria-label^="選擇"]').click()
    const group=page.locator('[role=group][aria-label*="藥品分類"]')
    await group.locator('[role=checkbox][aria-disabled=true]').first().waitFor()
    assert.equal(await group.locator('[role=checkbox]').count(),106)
    await page.getByPlaceholder('搜尋藥品分類').fill('A2 分類 061')
    const last=group.locator('[role=checkbox]:visible')
    assert.equal(await last.count(),1)
    assert.equal(await last.getAttribute('aria-checked'),String(width===390))
    const path='/content/products/'+item.id+'/terms/chia_medicine'
    const result=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(path))
    await last.click()
    assert.equal((await result).status(),200)
    assert.equal((await api(path)).terms.some(t=>t.label==='A2 分類 061'),width!==390)
    console.log('B10 all 106 terms, search and native write OK',width)
  }
  assert.deepEqual(problems,[])
} finally {
  await browser.close()
  await server.close()
}
