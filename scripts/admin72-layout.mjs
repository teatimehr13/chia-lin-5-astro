// Run on a fresh local copy. Exercise real hit targets, not just page width.
import assert from 'node:assert/strict'
import {startFour} from './four-lab.mjs'
import {localBrowser,adminPage} from './browser.mjs'

const {api,origin,server,project}=await startFour('ui',4747)
const {page,browser,context}=await localBrowser(origin)
const admin='/_emdash/admin/content/'
const view=(width,height=844)=>page.setViewportSize({width,height})
const shot=name=>page.screenshot({path:'evidence/4d/'+project.id+'-'+name+'.png',animations:'disabled'})
const tab=name=>page.locator('[data-cl-section="'+name+'"]').click()
const errors=[]
page.on('pageerror',e=>errors.push(e.message))
page.on('dialog',d=>d.accept())

try {
  await api('/auth/me','POST',{action:'dismissWelcome'})
  await adminPage(page)
  await view(980,768)
  await page.goto(admin+'products')
  const menu=page.locator('table[data-cl-protected=products] tbody button[aria-label$="的操作"]').first()
  await menu.waitFor()
  for(const width of [980,720,1000]){
    await view(width,768)
    assert(await menu.evaluate(button=>{
      const box=button.getBoundingClientRect()
      const parent=button.closest('[class*="overflow-x-auto"]')
      return !parent.scrollLeft && box.right<=parent.getBoundingClientRect().right &&
        button.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))
    }))
    await menu.click()
    await page.locator('[role=menu]').first().waitFor()
    await shot('menu-'+width)
    await page.keyboard.press('Escape')
  }
  console.log('B19 visible actions OK')
  for(const name of ['products','product_categories','news_categories']){
    await view(390)
    await page.goto(admin+name)
    if(name==='news_categories'){
      await page.locator('[data-cl-tree=topics] tbody button').first().click()
      const menu=page.locator('[data-cl-topic-actions]:popover-open')
      assert.deepEqual(await menu.locator('button').allTextContents(),['編輯','刪除'])
      assert.equal(await page.locator('#chia-order').count(),0)
      await shot('news-category-actions')
      await page.keyboard.press('Escape')
      continue
    }
    await page.locator('#chia-order').click()
    await page.locator('.rank-number').nth(1).click()
    const panel=page.locator('.rank-panel:popover-open')
    const input=panel.locator('input')
    await input.waitFor()
    assert(await panel.locator('.position').evaluate(el=>{
      const xs=Array.from(el.childNodes,n=>{
        const r=document.createRange()
        r.selectNode(n)
        return r.getBoundingClientRect().left
      })
      return xs.length===4 && xs.every((x,i)=>!i||x>xs[i-1])
    }))
    await shot(name+'-rank')
    await input.fill('3')
    await panel.locator('.position button').click()
    await panel.waitFor({state:'hidden'})
  }
  console.log('B17 numeric popovers OK')
  await view(320,700)
  await page.goto('/_emdash/admin/media')
  const search=page.locator('[data-media-library] input[placeholder*=檔名]')
  await search.fill('dispatch')
  assert(await search.evaluate(el=>el.clientWidth>=140&&!el.scrollLeft))
  await page.locator('main img[alt*="dispatch"]').first().click()
  const details=page.locator('[data-testid=media-detail-dialog-body]')
  await details.getByText('1122 × 1402').scrollIntoViewIfNeeded()
  assert(await details.evaluate(el=>el.scrollWidth===el.clientWidth))
  await shot('media')
  console.log('B21 search and dimensions OK')

  const client=await context.newCDPSession(page)
  await client.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2})
  await view(390)
  const edit=async(name,slug)=>{
    const {item}=await api('/content/'+name+'/'+slug)
    await page.goto(admin+name+'/'+item.id+'?locale=zh-TW')
    await page.locator('[data-cl-translation][data-compared=true]').waitFor({state:'attached'})
    return item
  }
  const gallery=page.locator('[data-editorial-field=gallery]')
  const product=await edit('products','product-70')
  await tab('images')
  const editorCanvas=page.locator('[data-emdash-editor-canvas]')
  await editorCanvas.evaluate(el=>{el.scrollTop=297})
  await page.mouse.move(27,84)
  await page.mouse.click(27,84)
  await page.locator('[data-cl-section=basic][aria-selected=true]').waitFor()
  await tab('images')
  await editorCanvas.evaluate(el=>{el.scrollTop=0})
  const add=gallery.getByRole('button',{name:'新增項目',exact:true})
  const box=await add.boundingBox()
  const finger=(type,x,y)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:x?[{x,y,id:1}]:[]})
  await finger('touchStart',box.x+box.width-8,box.y+8)
  await finger('touchEnd')
  await gallery.locator('svg.cursor-grab').nth(3).waitFor()
  await shot('add')
  console.log('B18 add button edge OK')
  await view(1024,768)
  await edit('products','product-70')
  await tab('images')
  const headers=gallery.locator('svg.cursor-grab').locator('..')
  for(let i=0;i<3;i++)await headers.nth(i).click({position:{x:44,y:25}})
  const bar=await page.locator('[aria-label="調整設定面板大小"]').boundingBox()
  await page.mouse.move(bar.x+bar.width/2,bar.y+bar.height/2)
  await page.mouse.down()
  await page.mouse.move(bar.x-250,bar.y+bar.height/2,{steps:20})
  await page.mouse.up()
  assert(await headers.evaluateAll(nodes=>nodes.length>=3&&nodes.every(n=>{
    const label=n.querySelector('span.truncate')
    return label.clientWidth && label.scrollWidth===label.clientWidth
  })))
  await shot('album')
  console.log('B22 collapsed labels OK')

  await view(390)
  const home=await edit('homepages','home')
  await tab('regions')
  const handles=key=>page.locator('[data-editorial-field="'+key+'"] svg.cursor-grab')
  // B23 creates its own autosave. Do not count that PUT as a touch reorder.
  const regionSaved=page.waitForResponse(r=>r.request().method()==='PUT'&&
    new URL(r.url()).pathname.endsWith('/content/homepages/'+home.id))
  const nested=page.locator('[id="field-regions.2.description_en"]')
  await page.locator('[id="field-regions.2.description_zh"]').fill('確認異動後可前往英文說明')
  await handles('regions').nth(2).locator('..').locator('.cl-caption').click()
  await nested.waitFor({state:'detached'})
  await tab('basic')
  const panel=page.locator('[data-cl-translation]')
  await panel.locator('[data-cl-field="regions.2.description_en"]').first().press('Enter')
  await page.waitForFunction(()=>{
    const e=document.activeElement,b=e.getBoundingClientRect()
    return e.id==='field-regions.2.description_en' && document.elementFromPoint(b.x+10,b.y+10)===e
  })
  await shot('translation')
  assert.equal((await regionSaved).status(),200)
  await edit('homepages','home')
  console.log('B23 expanded translation target OK')

  for(const key of ['slides','services','gallery']){
    const album=key==='gallery'
    if(album)await edit('products','product-70')
    await tab(album?'images':key)
    const grip=handles(key)
    const canvas=page.locator('[data-emdash-editor-canvas]')
    if(key==='services'){
      for(let i=0;i<2;i++)await grip.nth(i).locator('..').click({position:{x:44,y:25}})
    }
    await canvas.evaluate(el=>el.scrollTop=0)
    if(album)await canvas.evaluate((el,y)=>el.scrollTop=y,(await grip.first().boundingBox()).y-176)
    const start=await grip.nth(1).boundingBox(),end=await grip.first().boundingBox()
    const path='/content/'+(album?'products/'+product.id:'homepages/'+home.id)
    const read=async()=>(await api(path)).item.data[key]
    const [a,b,...rest]=await read()
    const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname.endsWith(path))
    const x=start.x+start.width/2,y=start.y+start.height/2
    await finger('touchStart',x,y)
    await page.waitForTimeout(360)
    for(let i=1;i<=20;i++){
      await finger('touchMove',x,y+(end.y-y)*i/20)
      await page.waitForTimeout(20)
    }
    await page.waitForTimeout(250)
    await finger('touchEnd')
    assert.equal((await saved).status(),200)
    assert.deepEqual(await read(),[b,a,...rest])
    await shot('touch-'+key)
    console.log('B20 touch and draft order OK',key)
  }
  await view(1024,768)
  await edit('products','product-106')
  await tab('content')
  const comment=page.locator('[data-editorial-field=title_zh] > button.absolute').first()
  const trigger=await comment.boundingBox()
  await finger('touchStart',trigger.x+trigger.width/2,trigger.y+trigger.height/2)
  await finger('touchEnd')
  const input=page.locator('[data-emdash-editor-canvas] aside textarea:focus')
  await input.waitFor()
  // The native settings panel collapses after initial focus. Check the settled
  // coordinates before any Playwright locator action can scroll it back.
  await page.waitForTimeout(1750)
  const point=await input.evaluate(el=>{
    const b=el.getBoundingClientRect()
    const x=b.x+b.width/2,y=b.y+b.height/2
    return document.elementFromPoint(x,y)===el ? {x,y} : null
  })
  assert(point,'Focused comment must remain clickable after layout')
  await finger('touchStart',point.x,point.y)
  await finger('touchEnd')
  await page.keyboard.type('test')
  assert.equal(await input.inputValue(),'test')
  await shot('comment')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Escape')
  console.log('B34 focused margin comment OK')
  await view(320,700)
  await page.goto('/news/')
  const last=page.locator('.nr-filters a').last()
  await last.click()
  await page.waitForURL('**/news/category/products/')
  await page.evaluate(()=>document.fonts.ready)
  await page.waitForFunction(()=>{
    const el=document.querySelector('.nr-filters a[aria-current]')
    return el && el.getBoundingClientRect().right<=el.parentElement.getBoundingClientRect().right+1
  })
  await shot('topic')
  // Exercise overflow too, even when the short Chinese labels all fit.
  await view(280,700)
  await page.reload()
  await page.evaluate(()=>document.fonts.ready)
  const topicVisible=()=>page.waitForFunction(()=>{
    const strip=document.querySelector('.nr-filters')
    const current=strip.querySelector('a[aria-current]')
    return strip.scrollLeft>0 && current.getBoundingClientRect().right<=strip.getBoundingClientRect().right+1
  })
  await topicVisible()
  await view(700,280)
  await page.waitForFunction(()=>document.querySelector('.nr-filters').scrollLeft===0)
  await view(280,700)
  await topicVisible()
  await shot('topic-scroll')
  for (const width of [280,300]) {
    await view(width,700)
    const links=page.locator('.nr-filters a')
    await links.first().focus()
    for (const key of ['Tab','Shift+Tab']) {
      for(let i=1;i<await links.count();i++) await page.keyboard.press(key)
      const focused=key==='Tab'?last:links.first()
      assert(await focused.evaluate(el=>{
        const box=el.getBoundingClientRect(),strip=el.parentElement.getBoundingClientRect()
        return document.activeElement===el && box.left>=strip.left-1 && box.right<=strip.right+1
      }))
    }
  }
  console.log('B24 B31 B33 news topic and keyboard focus OK')
  assert.deepEqual(errors,[])
} finally {
  await browser.close()
  await server.close()
}
