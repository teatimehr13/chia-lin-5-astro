// Local-only browser acceptance. Each run starts a new copy, never the studio.
import {startFour} from './four-lab.mjs'
import {localBrowser,adminPage} from './browser.mjs'
import {editorSession} from './d1-rights-auth.mjs'
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'

const {api,server,project,origin}=await startFour('ui',4661)
const dir='.local/A12-categories/'+project.id+'/'
mkdirSync(dir,{recursive:true})
console.log(dir)
const {page:p,browser}=await localBrowser(origin)
const errors=[]
p.on('pageerror',e=>errors.push(e.message))
const shot=n=>p.screenshot({path:dir+n+'.png',animations:'disabled'})
const one=(host,name)=>host.getByRole('button',{name,exact:true})
const modal=p.locator('[data-cl-category-dialog]')
const z=modal.locator('#field-title_zh')
const e=modal.locator('#field-title_en')
const roots=modal.locator('#field-parent')
const tree=p.locator('[data-cl-tree]')
const row=title=>tree.getByRole('link',{name:title,exact:true})
const close=()=>modal.getByLabel('關閉',{exact:true}).first().click()
const admin='/_emdash/admin/content/'
const waitReady=async()=>{
  await z.waitFor()
  await modal.locator('#field-title_zh:enabled').waitFor()
  assert.equal(await modal.locator('footer a').count(),0)
}
const save=async()=>{
  await one(modal,'儲存草稿').click()
  await one(modal,'發佈').waitFor()
}
const publish=async()=>{
  await one(modal,'發佈').click()
  await modal.waitFor({state:'hidden'})
}

async function trash(page,c,viewer){
  const trigger=page.locator('main a[href^="'+admin+c+'/new"]:visible')
  const add=page.getByRole('button',{name:/新增(藥品|消息)分類/})
  const tab=page.getByRole('tab',{name:/回收桶/})
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:width===390?844:900})
    await tab.click()
    await page.locator('[data-cl-tree]').waitFor({state:'detached'})
    assert.equal(await trigger.count(),0)
    assert.equal(await add.count(),0)
    await page.screenshot({path:dir+c+'-trash-'+(viewer?'viewer':'admin')+width+'.png'})
    await page.getByRole('tab',{name:/全部/}).first().click()
    await page.locator('[data-cl-tree] tbody a').first().waitFor()
    assert.equal(await trigger.count(),0)
    if(viewer)assert.equal(await add.count(),0)
    else {
      await add.click()
      await page.locator('[data-cl-category-dialog] #field-title_zh:enabled').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('[data-cl-category-dialog]').waitFor({state:'hidden'})
    }
  }
  await page.setViewportSize({width:1500,height:980})
  console.log('B47',c,viewer?'viewer':'admin','OK')
}
let decline=false
p.on('dialog',dialog=>decline ? dialog.dismiss() : dialog.accept())
try{
  await api('/auth/me','POST',{action:'dismissWelcome'})
  await adminPage(p)
  for(const [c,label,count] of [['product_categories','藥品分類',44],['news_categories','消息分類',4]]){
    const medicine=c==='product_categories'
    const base='/content/'+c
    const title=label+'驗收'
    await p.goto(admin+c)
    await tree.locator('tbody a').first().waitFor()
    const add=p.getByRole('button',{name:new RegExp('新增'+label)})
    await add.waitFor()
    await trash(p,c,false)
    assert.equal(await tree.locator('tbody tr').count(),count)
    assert.equal(await p.locator('#chia-order').count(),medicine?1:0)
    if(medicine){
      assert.equal(await tree.locator('th').count(),3)
      assert.equal(await tree.locator('th').last().innerText(),'商品數')
      assert(await tree.locator('tbody tr').evaluateAll(rows=>rows.every(row=>row.cells.length===3 && row.querySelectorAll('a').length===1)))
      const fold=tree.locator('.cl-fold').first()
      const rect=await fold.boundingBox()
      const txt=await fold.locator('+a').boundingBox()
      assert(Math.abs(rect.y+rect.height/2-txt.y-txt.height/2)<1)
      await fold.click()
      assert(await tree.locator('tbody tr').count()<count)
      await fold.click()
    }else{
      assert.deepEqual(await tree.locator('th').allTextContents(),['名稱','操作'])
      assert.deepEqual(await tree.locator('tbody a').allTextContents(),['出貨公告','操作指引','網站公告','產品資訊'])
    }
    for(const width of [1440,390,280]){
      await p.setViewportSize({width,height:width===1440?900:800})
      await shot(c+'-list-'+width)
      assert(await tree.evaluate(el=>el.clientWidth>=el.scrollWidth))
      // Each delayed dependency must keep the dialog closed until it settles.
      const checks=['**/_emdash/api/auth/me']
      if(medicine)checks.push('**/_emdash/api/content/product_categories?status=published*')
      for(const url of checks){
        let release
        const gate=new Promise(resolve=>{release=resolve})
        await p.route(url,async route=>{await gate;await route.continue()},{times:1})
        try {
          await Promise.all([p.waitForRequest(url),tree.locator('tbody a').first().click()])
          await modal.locator('form[aria-busy=true]').waitFor({state:'attached'})
          assert(await modal.isHidden())
        } finally {release()}
        await modal.waitFor()
        assert.equal(await modal.locator('form').getAttribute('aria-busy'),'false')
        assert(await z.isEnabled() && await e.isEnabled())
        if(medicine)assert(await roots.isEnabled())
        await close()
      }
      if(!medicine){
        await one(tree,'出貨公告操作').click()
        await one(p.locator('[data-cl-topic-actions]'),'編輯').click()
        await waitReady()
        assert.equal(await z.inputValue(),'出貨公告')
        await shot(c+'-edit-'+width)
        await close()
      }
      await add.click()
      await waitReady()
      if(medicine)await modal.locator('#field-parent:enabled').waitFor()
      assert.equal(await roots.count(),medicine?1:0)
      assert(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.getBoundingClientRect().right<=innerWidth))
      await shot(c+'-new-'+width)
      await close()
    }
    await p.setViewportSize({width:390,height:844})
    await add.click()
    await waitReady()
    if(medicine)await modal.locator('#field-parent:enabled').waitFor()
    await z.fill('  ')
    await one(modal,'儲存草稿').click()
    await modal.getByRole('alert').waitFor()
    assert(await z.evaluate(el=>el===document.activeElement))
    await z.fill(title)
    assert.doesNotMatch(await modal.innerText(),/英文名稱尚未填寫|填寫後才會顯示英文版|前往填寫/)
    await e.fill('Category demo')
    decline=true
    await p.keyboard.press('Escape')
    assert.equal(await e.inputValue(),'Category demo')
    decline=false
    if(medicine)await roots.selectOption({index:1})
    await save()
    await z.press('Enter')
    await one(modal,'發佈').waitFor()
    await shot(c+'-draft')
    await close()
    await row(title).click()
    await waitReady()
    assert.equal(await e.inputValue(),'Category demo')
    if(medicine){
      await modal.locator('#field-parent:enabled').waitFor()
      assert(await roots.inputValue())
    }
    await publish()
    const list=async()=>(await api(base+'?limit=100')).items
    const created=(await list()).find(r=>r.data.title_zh===title)
    assert.equal(created.status,'published')
    const key=base+'/'+created.id
    const get=()=>api(key)
    console.log(c,'create, draft, publish and layout OK')
    await p.setViewportSize({width:1440,height:900})
    const edit=async()=>{
      await row(title).click()
      await waitReady()
      if(medicine)await modal.locator('#field-parent:enabled').waitFor()
    }
    await edit()
    if(medicine)assert.equal(await roots.locator('option').filter({hasText:title}).count(),0)
    await e.fill('')
    await save()
    await modal.getByText(/將不再顯示/).waitFor()
    await shot(c+'-warning')
    decline=true
    await one(modal,'發佈').click()
    decline=false
    assert.equal((await get()).item.liveData.title_en,'Category demo')
    await e.fill('Category test')
    await save()
    const changed=await get()
    assert.equal(changed.item.liveData.title_en,'Category demo')
    await publish()
    assert.equal((await get()).item.data.title_en,'Category test')
    await edit()
    const latest=await get()
    const other=await api(key,'PUT',{_rev:latest._rev,data:{title_en:'Other saved draft'}})
    await e.fill('Unsaved')
    await one(modal,'儲存草稿').click()
    await modal.getByRole('alert').waitFor()
    await shot(c+'-conflict')
    assert.equal((await get())._rev,other._rev)
    assert.equal(await e.inputValue(),'Unsaved')
    await close()
    await api(key+'/discard-draft','POST',{_rev:other._rev})
    console.log(c,'edit and stale write held')
    if(!medicine){
      const remove=async title=>{
        await one(tree,title+'操作').click()
        const menu=p.locator('[data-cl-topic-actions]')
        assert.deepEqual(await menu.locator('button').allTextContents(),['編輯','刪除'])
        await one(menu,'刪除').click()
        await one(modal,'移至回收桶').waitFor()
      }
      await remove('出貨公告')
      await one(modal,'移至回收桶').click()
      await modal.getByRole('alert').waitFor()
      assert.match(await modal.innerText(),/引用/)
      await shot('blocked-delete')
      await close()
      await remove(title)
      const updated=await api(key,'PUT',{_rev:(await get())._rev,data:{title_en:'Newer'}})
      await one(modal,'移至回收桶').click()
      await modal.getByRole('alert').waitFor()
      assert.equal((await get())._rev,updated._rev)
      await close()
      await remove(title)
      await one(modal,'移至回收桶').click()
      await modal.waitFor({state:'hidden'})
      await row(title).waitFor({state:'hidden'})
      assert(!(await list()).some(r=>r.id===created.id))
      console.log('reference, stale delete and trash OK')
    }
    await p.route('**/_emdash/api/auth/me',r=>r.fulfill({status:503,json:{success:false}}))
    await tree.locator('tbody a').first().click()
    await modal.getByText(/無法載入分類或確認權限/).waitFor()
    assert(await z.isDisabled())
    assert.equal(await one(modal,'儲存草稿').count(),0)
    await shot(c+'-failed')
    await close()
    await p.unroute('**/_emdash/api/auth/me')
    console.log(c,'auth failure locked')
  }
  const viewer=await editorSession(origin,api)
  try {
    await viewer.request('/auth/me','POST',{action:'dismissWelcome'})
    const v=viewer.page
    v.on('pageerror',e=>errors.push(e.message))
    for(const c of ['product_categories','news_categories']){
      await v.goto(admin+c)
      await v.locator('[data-cl-tree] tbody a').first().waitFor()
      await trash(v,c,true)
      await v.locator('[data-cl-tree] tbody a').first().click()
      const view=v.locator('[data-cl-category-dialog]')
      await view.getByText(/僅供檢視/).waitFor()
      assert.match(await view.locator('h2').innerText(),/^查看/)
      assert.equal(await view.locator('footer a').count(),0)
      assert(await view.locator('#field-title_zh').isDisabled())
      assert.equal(await v.locator('#chia-order').count(),0)
      assert.equal(await v.locator('[data-cl-tree] tbody button[aria-label$="操作"]').count(),0)
      assert.equal(await v.getByRole('button',{name:/新增(藥品|消息)分類/}).count(),0)
      await v.screenshot({path:dir+c+'-viewer.png'})
      await v.keyboard.press('Escape')
      await view.waitFor({state:'hidden'})
      console.log(c,'role 40 read-only OK')
    }
  }finally{await viewer.close()}
  assert.deepEqual(errors,[])
} catch(error){
  console.log(errors,(await p.locator('main').innerText({timeout:900}).catch(()=>'' )).slice(0,190),await modal.allInnerTexts())
  await shot('failure')
  throw error
} finally {
  await browser.close()
  await server.close()
}
