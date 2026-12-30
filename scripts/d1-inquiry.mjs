// All mutation, selection, and notification previews are local to a new lab.
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {startFour} from './four-lab.mjs'
import {seedMenus} from './nav4b-seed.mjs'
import {localBrowser} from './browser.mjs'

const report = {start:new Date(),complete:false,steps:[],errors:[],posts:[],blocked:0}
const {api,origin,project,server} = await startFour('inquiry',4651)
Object.assign(report,{origin,lab:project.id})
const output = ()=>writeFileSync('evidence/4d/inquiry-'+project.id+'.json',JSON.stringify(report,null,2)+'\n')
const log = (step,data={})=>{ report.steps.push({step,...data}); console.log(step,data); output() }
const key='chia-lin.preview.inquiry.v2'
const code='Lab-4D1'
const base='/content/products'
const create=async slug=>{
  const data={code,title_zh:'同名測試商品',title_en:'Identical Test Product',english_enabled:true,
    specification_zh:'4T',specification_en:'4T'}
  const {item}=await api(base,'POST',{slug,locale:'zh-TW',data})
  return base+'/'+item.id
}
const change=async(path,op,data)=>{
  const {_rev}=await api(path)
  if(op==='save')return api(path,'PUT',{_rev,data})
  return api(path+'/'+op,'POST',{_rev})
}
const read=async(lang,id=code)=>{
  const response=await fetch(origin+'/api/catalogue.json?lang='+lang+'&code='+encodeURIComponent(id))
  assert.equal(response.status,200)
  const rows=await response.json()
  assert.equal(rows.length,1)
  const {productId,selectionVersion,wpId,code:actual}=rows[0]
  assert.equal(actual,id)
  assert.ok(productId)
  assert.match(selectionVersion,/^[a-f0-9]{32}$/)
  return {code:id,wpId,productId,selectionVersion,qty:4}
}
const sent=async(item,status,lang='zh')=>{
  const response=await fetch(origin+'/api/inquiry/',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({nonce:'local',consent:true,website:'',lang,items:[item]})})
  assert.equal(response.status,status)
  const result=await response.json()
  if(status===200)assert.equal(result.data[0].productId,item.productId)
  else assert.deepEqual(result,{success:false})
  return response.status
}
const link=({productId,code,selectionVersion,qty})=>'?'+new URLSearchParams({
  items:code,item_qty:qty,item_ids:productId,item_versions:selectionVersion
})
let browser
try {
  await seedMenus(api)
  const old=await create('lab-original')
  const replacement=await create('lab-replacement')
  await change(old,'publish')
  const first=await read('zh')
  await assert.rejects(change(replacement,'publish'),e=>e.status===409 && e.message.includes('PRODUCT_CODE_TAKEN'))
  assert.deepEqual(await read('zh'),first)
  log('same code rejected before publication',{status:409,first})
  const client=await localBrowser(origin)
  browser=client.browser
  const {page}=client
  report.chrome=browser.version()
  page.on('pageerror',error=>report.errors.push(error.name))
  await page.route('**/*',route=>{
    const request=route.request()
    const url=new URL(request.url())
    if(url.origin===origin){
      if(['HEAD','GET'].includes(request.method()))return route.continue()
      if(request.method()==='POST' && url.href===origin+'/api/catalogue.json'){
      const data=request.postDataJSON()
      assert.deepEqual(Object.keys(data).sort(),['codes','lang'])
      assert.ok(['zh','en'].includes(data.lang)&&data.codes.length>0&&data.codes.length<=50&&data.codes.every(k=>/^[a-zA-Z0-9_.-]{1,96}$/.test(k)))
      assert.ok(!request.headers().referer)
      return route.continue()
    }
      if(url.pathname==='/api/inquiry/'&&request.method()==='POST'){
        const payload=request.postDataJSON()
        const keys=obj=>Object.keys(obj).sort().join(',')
        if(keys(payload)==='consent,items,lang,nonce,website'&&payload.website===''&&payload.nonce==='local'&&payload.consent&&
           payload.items.every(row=>keys(row)==='code,productId,qty,selectionVersion,wpId')){
          report.posts.push({lang:payload.lang,items:payload.items})
          return route.continue()
        }
      }
    }
    report.blocked++
    return route.abort()
  })
  const rows=page.locator('#iq-rows li')
  const qty=rows.first().locator('[data-qty]')
  const warning=page.locator('#iq-unavailable')
  const submit=page.locator('#request [type=submit]:enabled')
  const ready=async()=>{await submit.waitFor();assert.ok(!new URL(page.url()).searchParams.has('items'))}
  const open=async path=>{assert.equal((await page.goto(path)).status(),200);await ready()}
  const reload=async()=>{await page.reload();await ready()}
  const fill=async()=>{
    for(const [name,value] of Object.entries({name:'Test',phone:'00000000',email:'test@example.invalid',message:'Local test'}))
      await page.locator('#request [name="'+name+'"]').fill(value)
    await page.locator('#iq-consent').check()
  }
  const expectBlocked=async (label,remaining=0)=>{
    assert.equal(await rows.count(),remaining)
    assert.equal(await warning.isVisible(),true)
    const before=report.posts.length
    await fill()
    await submit.click()
    assert.equal(await warning.locator('button').evaluate(button=>document.activeElement===button),true)
    assert.equal(await page.locator('#iq-preview').isVisible(),false)
    assert.equal(report.posts.length,before)
    log(label,{rows:remaining,warning:await warning.innerText(),posts:0})
  }
  const preview=async(status,expected)=>{
    await fill()
    const pending=page.waitForResponse(r=>r.url()===origin+'/api/inquiry/')
    await submit.click()
    const response=await pending
    assert.equal(response.status(),status)
    assert.deepEqual(report.posts.at(-1).items,[expected])
    if(status===200) {
      await page.locator('#iq-preview').waitFor()
      assert.match(await page.locator('#iq-email li').textContent(),/× 4$/)
    } else {
      await page.locator('#iq-status.invalid').waitFor()
      assert.equal(await page.locator('#iq-preview').isVisible(),false)
    }
  }
  const pick=async()=>{
    await page.goto('/products/')
    await page.waitForFunction(()=>window.ChiaCatalog&&document.querySelector('#query').oninput)
    await page.locator('#query').fill(code)
    await page.locator('#results article:has(a[data-product="'+code+'"]) [data-pick]').click()
    await page.locator('#carry').click()
    await page.locator('#panel [data-inquiry]').click()
    await page.waitForURL(url=>url.pathname==='/contact/')
    await ready()
    assert.equal(await qty.inputValue(),'1')
    await qty.fill('4')
    await qty.blur()
  }
  const switchTo=async path=>{
    await page.locator('#mast a.lang:visible').first().click()
    await page.waitForURL(url=>url.pathname===path)
    await ready()
  }
  await pick()
  await reload()
  assert.equal(await qty.inputValue(),'4')
  await preview(200,first)
  await switchTo('/en/contact-us/')
  const en=await read('en')
  assert.equal(en.productId,first.productId)
  assert.equal(en.selectionVersion,first.selectionVersion)
  await preview(200,en)
  await switchTo('/contact/')
  log('browser picked, reloaded and switched languages',{qty:4,preview:[200,200]})
  await change(old,'unpublish')
  await change(replacement,'publish')
  const next=await read('zh')
  assert.notEqual(first.productId,next.productId)
  assert.equal(first.selectionVersion,next.selectionVersion)
  await preview(422,first)
  await reload()
  await expectBlocked('same title, code and spec reassigned, then reloaded')
  for (const width of [320,1500]){
    await page.setViewportSize({width,height:900})
    await page.evaluate(()=>document.fonts.ready)
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
    assert.ok(overflow<=1)
    const file='inquiry-'+project.id+'-'+width+'.png'
    await page.locator('#iq-items').screenshot({path:'evidence/4d/'+file,animations:'disabled'})
    log('unavailable warning viewport',{width,overflow,file})
  }
  await switchTo('/en/contact-us/')
  await expectBlocked('reassigned, switched language')
  await open('/contact/'+link(first))
  await expectBlocked('original complete URL after replacement')
  log('stale tab + forged current wpId + old schema',{
    browser:422,old:await sent(first,422),currentWpId:await sent({...first,wpId:next.wpId},422),
    oldSchema:await sent({code,qty:4,wpId:next.wpId},400),fresh:await sent(next,200)})
  await pick()
  await preview(200,next)
  log('explicit reselection starts at 1, manually set to 4',{productId:next.productId})
  await change(replacement,'save',{code:'Lab-New'})
  await preview(200,next)
  await change(replacement,'publish')
  await reload()
  await expectBlocked('code changed on same record')
  const renamed=await read('zh','Lab-New')
  assert.equal(renamed.productId,next.productId)
  assert.notEqual(renamed.selectionVersion,next.selectionVersion)
  await change(replacement,'save',{specification_en:'8T'})
  await change(replacement,'publish')
  await open('/contact/'+link(renamed))
  await expectBlocked('English spec change invalidates original Chinese selection')
  log('version mismatch',{old:await sent(renamed,422),fresh:await sent(await read('zh','Lab-New'),200)})
  await change(old,'publish')
  assert.deepEqual(await read('zh'),first)
  await open('/contact/'+link(first))
  await preview(200,first)
  log('original record restored unchanged',{preview:200})
  await open('/contact/?items='+code+'&item_qty=4')
  await expectBlocked('legacy URL')
  await reload()
  await expectBlocked('legacy URL after reload')
  await page.evaluate(k=>{
    sessionStorage.removeItem(k)
    sessionStorage.setItem('chia-lin.preview.inquiry.v1',JSON.stringify([['81',8]]))
  },key)
  await reload()
  await expectBlocked('legacy storage')
  await warning.locator('button').click()
  assert.equal(await warning.isVisible(),false)
  assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),key),null)
  await page.addInitScript(()=>Object.defineProperty(window,'sessionStorage',{get(){throw new DOMException('blocked','SecurityError')}}))
  await pick()
  await switchTo('/en/contact-us/')
  await preview(200,en)
  log('disabled storage, catalogue to contact then English',{qty:4,preview:200})
  await change(old,'unpublish')
  await switchTo('/contact/')
  await expectBlocked('disabled storage, missing product')
  await switchTo('/en/contact-us/')
  await expectBlocked('disabled storage, unavailable selection remains blocked')
  await change(old,'save',{english_enabled:false})
  await change(old,'publish')
  const zhOnly=await read('zh')
  const zh81=await read('zh','81'),en81=await read('en','81')
  assert.notEqual(zh81.wpId,en81.wpId)
  assert.equal(zh81.productId,en81.productId)
  assert.equal(zh81.selectionVersion,en81.selectionVersion)
  await open('/contact/?'+new URLSearchParams({
    items:'81,'+code,item_qty:'4,7',item_ids:zh81.productId+','+zhOnly.productId,
    item_versions:zh81.selectionVersion+','+zhOnly.selectionVersion
  }))
  assert.equal(await rows.count(),2)
  await switchTo('/en/contact-us/')
  await expectBlocked('disabled storage, one translation missing, no partial preview',1)
  assert.equal(await qty.inputValue(),'4')
  await switchTo('/contact/')
  assert.equal(await rows.count(),2)
  assert.equal(await warning.isVisible(),false)
  assert.equal(await rows.last().locator('[data-qty]').inputValue(),'7')
  await switchTo('/en/contact-us/')
  await warning.locator('button').click()
  await preview(200,en81)
  log('disabled storage, recovered original language then explicitly removed unavailable translation',{
    quantityRestored:7,quantityRemaining:4,langSpecificWpIds:[zh81.wpId,en81.wpId],productId:en81.productId,preview:200
  })
  assert.deepEqual(report.errors,[])
  assert.equal(report.blocked,0)
  assert.equal(server.flags().d1Error,false)
  assert.equal(server.flags().sqliteBusy,false)
  report.complete=true
} finally {
  await browser?.close()
  await api('/auth/logout','POST',{}).catch(()=>{})
  report.flags=server.flags()
  await server.close()
  report.end=new Date()
  output()
}
