// 僅對嘉林新案 4633 的公開頁進行測試。阻擋外站、帳戶和預覽核對以外的寫入，假資料不出瀏覽器。
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const origin = 'http://localhost:4633'
const out = fileURLToPath(new URL('../evidence/4d/inquiry-browser/', import.meta.url))
mkdirSync(out, { recursive: true })
const stamp = () => new Date().toLocaleString('sv-SE', { timeZone:'Asia/Taipei' })
const report = {
  site: origin, zone:'Asia/Taipei', started:stamp(), checks:[], screenshots:[],
  network:{ external:0, blocked:0, verification:0, contactFields:0 }, errors:[]
}
const browser = await chromium.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
report.chrome = browser.version()
const context = await browser.newContext({
  baseURL:origin, locale:'zh-TW', timezoneId:'Asia/Taipei', serviceWorkers:'block',
  reducedMotion:'reduce', viewport:{ width:1440, height:960 }
})
const page = await context.newPage()
page.setDefaultTimeout(35000)
page.on('pageerror', err=>report.errors.push(err.name))
const net = report.network
const exact = (value, keys) => Object.keys(value).sort().join('|') === keys
await context.route('**/*', async route=>{
  const request = route.request()
  const url = new URL(request.url())
  if (['blob:','data:'].includes(url.protocol)) return route.continue()
  if (url.origin !== origin) net.external++
  else if (['GET','HEAD'].includes(request.method()) && (!url.pathname.startsWith('/_emdash/') ||
    url.pathname.startsWith('/_emdash/api/media/file/'))) return route.continue()
  else if(request.method()==='POST' && url.href===origin+'/api/catalogue.json'){
      const data=request.postDataJSON()
      assert.deepEqual(Object.keys(data).sort(),['codes','lang'])
      assert.ok(['zh','en'].includes(data.lang)&&data.codes.length>0&&data.codes.length<=50&&data.codes.every(k=>/^[a-zA-Z0-9_.-]{1,96}$/.test(k)))
      assert.ok(!request.headers().referer)
      return route.continue()
    }
  else if (request.method()==='POST' && url.href===origin+'/api/inquiry/') {
    const payload = request.postDataJSON()
    if (exact(payload,'items|lang|nonce|website') && payload.website==='' &&
        payload.nonce==='local' && ['zh','en'].includes(payload.lang) &&
        payload.items.every(item => exact(item,'code|productId|qty|selectionVersion|wpId') && /^\d+$/.test(item.code)
          && /^[a-z0-9]{26}$/i.test(item.productId) && /^[0-9a-f]{32}$/.test(item.selectionVersion))) {
      net.verification++
      return route.continue()
    }
    net.contactFields++
  }
  net.blocked++
  return route.abort()
})
const el = selector => page.locator(selector)
const rows = el('#iq-rows li')
const input = key => el('#request [name="'+key+'"]')
const submit = () => el('#request [type=submit]').click()
const path = () => new URL(page.url()).pathname
const contact = lang => lang==='en' ? '/en/contact-us/' : '/contact/'
const catalogue = lang => lang==='en' ? '/en/products/' : '/products/'
const selection = rows => '?items='+rows.map(p=>p.code).join(',')+
  '&item_ids='+rows.map(p=>p.productId).join(',')+'&item_versions='+rows.map(p=>p.selectionVersion).join(',')
let step = '開啟 Chrome'
function start(name) { step = name }
function pass(details) { report.checks.push({ name:step, details }); console.log('通過',step) }
// "load" can precede the on-demand selection fetch. Wait for the same
// enabled action a visitor can see, then check the exact row count immediately.
const inquiryReady = () => el('#request [type=submit]:enabled').waitFor()
async function open(pathname, expected) {
  const url = new URL(pathname,origin)
  assert.equal(url.origin,origin)
  const res = await page.goto(url.href,{ waitUntil:'load' })
  assert.equal(res?.status(),200,pathname)
  await page.waitForFunction(expect=>window.ChiaCatalog && window.ChiaWP?.page===expect, expected)
  if(expected==='inquiry')await inquiryReady()
}
async function size(width) {
  await page.setViewportSize({ width, height:width>760?960:844 })
  await page.evaluate(()=>document.fonts.ready)
}
async function capture(file,selector) {
  await page.evaluate(()=>document.fonts.ready)
  const region = el(selector)
  assert.ok(await region.isVisible())
  const original = page.viewportSize()
  const card = selector.startsWith('#iq-')
  if (card) {
    // 避免長卡片在單張裁切截圖時與固定頁首重疊，保持相同 CSS 寬度。
    const box = await region.boundingBox()
    if (box.height + 240 > original.height) await page.setViewportSize({ width:original.width, height:Math.ceil(box.height+240) })
    await region.evaluate(element=>element.scrollIntoView({ block:'center', behavior:'instant' }))
  }
  await region.locator('img').evaluateAll(images=>Promise.all(images.map(image=>image.decode())))
  if (selector==='#panel') {
    const thumb = region.locator('.results img').first()
    assert.ok(await thumb.isVisible())
    assert.ok((await thumb.boundingBox()).width>=16)
  }
  const overflow = await region.evaluate(element=>Math.max(
    document.documentElement.scrollWidth - innerWidth, element.scrollWidth - element.clientWidth))
  assert.ok(overflow<=1, file+' 超寬 '+overflow)
  await region.screenshot({ path:out+file+'.png', animations:'disabled' })
  if (card) await page.setViewportSize(original)
  report.screenshots.push(file+'.png')
}
async function switchLanguage(destination) {
  if (!await el('#mast a.lang:visible').count()) await el('#hamburger').click()
  const link = el('#mast a.lang:visible, #mobile > a:last-child:visible').first()
  assert.equal(new URL(await link.getAttribute('href'),origin).pathname, destination)
  await link.click()
  await page.waitForURL(url=>url.pathname===destination)
  await page.waitForLoadState('load')
  await inquiryReady()
}
async function openList(expected) {
  await el('#carry').click()
  await el('#quote-preview').waitFor()
  assert.equal(await el('#quote-preview li button').count(),expected)
  await page.keyboard.press('Escape')
  await el('#mast [data-search]').click()
  await el('#panel [data-list]').click()
  assert.equal(await el('#panel [data-remove]').count(),expected)
}
async function validContact() {
  for (const [key,value] of Object.entries({name:'LOCAL QA',phone:'00000000',email:'test@example.invalid',message:'Local only'}))
    await input(key).fill(value)
  assert.equal(await input('consent').count(),0)
}
async function checkPairs() {
  start('十三組同名商品的雙語通知逐列核對')
  await open(catalogue('zh'),'catalog')
  const pairs=await page.evaluate(()=>Object.values(Object.groupBy(ChiaCatalog.items,p=>p.title))
    .filter(group=>group.length>1).map(group=>group.map(p=>({code:p.code,title:p.title,spec:p.spec,productId:p.productId,selectionVersion:p.selectionVersion}))))
  assert.equal(pairs.length,13)
  const products=pairs.flat()
  assert.equal(products.length,26)
  for (const lang of ['zh','en']) {
    for (let i=0;i<products.length;i+=10) {
      const batch = products.slice(i,i+10)
      await open(contact(lang)+selection(batch),'inquiry')
      await validContact()
      await submit()
      await el('#iq-preview').waitFor()
      const mail = await el('#iq-email li').allTextContents()
      assert.equal(mail.length,batch.length)
      assert.equal(await el('#iq-line li').count(),Math.min(batch.length,3))
      assert.equal(await el('#iq-line dd:first-of-type').textContent(),'共 '+batch.length+' 項。請查收公司信箱。')
      for (const [j,p] of batch.entries()) {
        const label = ['品號 '+p.code,p.title,p.spec].filter(Boolean).join(' · ').replace(/\s+/g,' ')
        assert.equal(mail[j].replace(/\s+/g,' '),label+' × 1')
      }
    }
  }
  report.pairs=pairs.map(group=>group.map(p=>p.code))
  page.once('dialog',dialog=>dialog.accept())
  await el('#iq-clear').click()
  assert.equal(await rows.count(),0)
  pass('每語各 26 品項分三批，Email 列出明細，LINE 列出前三項及查信提醒')
}
async function verifyForm(lang) {
  const en = lang==='en'
  start(lang+' 表單必填、電話、信箱及隱藏欄位')
  assert.equal(await input('consent').count(),0)
  const before = net.verification
  await submit()
  assert.equal(await page.evaluate(()=>document.activeElement.name),'name')
  await input('name').fill('LOCAL QA')
  await input('phone').fill('000')
  await submit()
  assert.equal(await page.evaluate(()=>document.activeElement.name),'phone')
  await input('phone').fill(en ? '+1 (000) 000-0000 ext. 12' : '０２－００００－００００ 分機１２')
  await input('email').fill('invalid')
  await submit()
  assert.equal(await page.evaluate(()=>document.activeElement.name),'email')
  await input('email').fill('test@example.invalid')
  await submit()
  assert.equal(await page.evaluate(()=>document.activeElement.name),'message')
  await input('message').fill('<em>QA</em> & 0123456789'.repeat(4))
  await input('website').evaluate(el=>el.value='bot')
  await submit()
  assert.equal(await el('#iq-status.invalid').count(),1)
  await input('website').evaluate(el=>el.value='')
  assert.equal(net.verification,before)
  pass('無效資料均未發出核對請求')
  start(lang+' 同源核對及 Email、LINE 本機模擬')
  const response = page.waitForResponse(res=>res.url()===origin+'/api/inquiry/')
  await submit()
  const res = await response
  assert.equal(res.status(),200)
  assert.match(res.headers()['cache-control']??'',/no-store/)
  await el('#iq-preview').waitFor()
  assert.match(await el('#iq-status').innerText(),en ? /Nothing was sent/ : /尚未送出/)
  assert.equal(net.verification,before+1)
  for (const channel of ['email','line']) {
    const card = el('#iq-'+channel)
    await card.locator('summary').click()
    const lines = await card.locator('li').allInnerTexts()
    assert.equal(lines.length,2)
    if(channel==='line') {
      assert.equal(await card.locator('dd').first().innerText(),'共 2 項。請查收公司信箱。')
      const mail=await el('#iq-email li').allInnerTexts()
      assert.deepEqual(lines,mail.map(text=>{
        const [code,title,...spec]=text.split(' · ')
        return title+'　'+[code,...spec].join(' · ')
      }))
      assert.match(await card.textContent(),/聯絡人L＊/)
      assert.doesNotMatch(await card.textContent(),/LOCAL QA|example\.invalid|<em>QA|0000|００００/)
      await capture(lang+'-'+channel,'#iq-'+channel)
      continue
    }
    assert.doesNotMatch(await card.textContent(),/已同意|同意聲明/)
    assert.match(lines[0],/^品號 81 · .*1000T\(瓶\).*× 7$/)
    assert.match(lines[1],/^品號 230 · .*20P\(小盒\).*× 1$/)
    assert.equal(await card.locator('em').count(),0)
    const message = await card.locator('dd').last().innerText()
    assert.ok(message.includes('<em>QA</em>'))
    await capture(lang+'-'+channel,'#iq-'+channel)
  }
  assert.ok(await page.evaluate(()=>[localStorage,sessionStorage].every(storage =>
    !Object.values(storage).some(v=>/LOCAL QA|example\.invalid|<em>QA/.test(v)))))
  const saved=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('chia-lin.preview.inquiry.v2')))
  assert.deepEqual(saved.map(row=>row.slice(0,2)),[['81',7],['230',1]])
  assert.deepEqual(saved,await page.evaluate(()=>['81','230'].map((code,i)=>{
    const p=ChiaCatalog.byCode.get(code)
    return [code,i?1:7,p.productId,p.selectionVersion]
  })))
  await input('message').fill('Local only')
  assert.equal(await el('#iq-preview').isVisible(),false)
  pass('Email 保留 81 × 7、230 × 1，LINE 核對品號規格與數量，只顯示姓名首字。變更留言後舊結果失效')
}

try {
  start('目錄、健保碼、重複加入、移除復原及複製備援')
  await open('/products/', 'catalog')
  assert.equal(await el('#results article').count(),12)
  await el('#query').fill('ＡＣ５５５６３１００')
  assert.ok(await el('#results article').count())
  await el('#query').fill('555631')
  assert.ok(await el('#results article').count())
  const pairTitle=await page.evaluate(()=>ChiaCatalog.byCode.get('81').title)
  await el('#query').fill(pairTitle)
  const card = code => el('#results article:has(a[data-product="'+code+'"]) [data-pick]')
  for(const code of ['81','230']) await card(code).click()
  assert.equal(await card('230').getAttribute('aria-disabled'),'true')
  await card('230').evaluate(button=>button.click())
  await openList(2)
  await el('#panel [data-remove]').first().click()
  assert.equal(await el('#panel [data-remove]').count(),1)
  await el('#panel .quote-undo button').click()
  assert.equal(await el('#panel [data-remove]').count(),2)
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true}))
  await el('#copy').click()
  assert.match(await el('#panel textarea').inputValue(),/品號 81[\s\S]+品號 230/)
  await el('#panel [data-inquiry]').click()
  await rows.nth(1).waitFor()
  assert.equal(path(),contact('zh'))
  pass('12 件首頁、全形和部分健保碼、同名商品分列、未使用系統剪貼簿')
  start('數量、重整、跨語言與手機畫面')
  const amount = rows.first().locator('[data-qty]')
  for(const [value,expected] of [['0','1'],['10000','9999'],['1.5','1'],['7','7']]){
    await amount.fill(value)
    await amount.blur()
    assert.equal(await amount.inputValue(),expected)
  }
  await page.reload()
  await inquiryReady()
  assert.equal(await amount.inputValue(),'7')
  await capture('zh-1440','#inquiry')
  await size(820)
  await capture('zh-820','#inquiry')
  await size(390)
  await capture('zh-390','#inquiry')
  await switchLanguage(contact('en'))
  assert.equal(await amount.inputValue(),'7')
  assert.match(await rows.first().innerText(),/No\. 81/)
  assert.doesNotMatch(await el('#inquiry form').innerText(),/[\p{Script=Han}]/u)
  await size(1440)
  await capture('en-1440','#inquiry')
  await size(820)
  await capture('en-820','#inquiry')
  await size(390)
  await capture('en-390','#inquiry')
  await size(320)
  await capture('en-320','#inquiry')
  pass('同一分頁跨語及重整保留品號數量，1440、820、390 及英文 320 畫面無橫溢')
  await verifyForm('en')
  await size(1440)
  await switchLanguage(contact('zh'))
  await verifyForm('zh')
  start('超過三項展開收合、移除、單次網址選品、LINE 前三項及剩餘項數')
  assert.equal(await page.evaluate(()=>ChiaCatalog.items.length),2,'Only selected products loaded on contact')
  await open(catalogue('zh'),'catalog')
  const codes = await page.evaluate(()=>ChiaCatalog.items.slice(0,12))
  await open('/contact/'+selection(codes),'inquiry')
  assert.equal(new URL(page.url()).searchParams.has('items'),false)
  assert.equal(await rows.count(),12)
  assert.equal(await el('#iq-rows li:visible').count(),12)
  assert.equal(await el('#iq-expand').isVisible(),false)
  await size(390)
  await el('#iq-expand').waitFor()
  assert.equal(await el('#iq-rows li:visible').count(),3)
  await el('#iq-expand').click()
  assert.equal(await el('#iq-rows li:visible').count(),12)
  await rows.nth(6).locator('[data-drop]').click()
  await el('#iq-expand').click()
  await page.reload()
  await inquiryReady()
  assert.equal(await rows.count(),11)
  assert.equal(await el('#iq-rows li:visible').count(),3)
  await validContact()
  await submit()
  await el('#iq-preview').waitFor()
  assert.equal(await el('#iq-email li').count(),11)
  assert.equal(await el('#iq-line dd:first-of-type').textContent(),'共 11 項。請查收公司信箱。')
  assert.equal(await el('#iq-line li').count(),3)
  assert.match(await el('#iq-line').textContent(),/另有 8 項，詳見 Email/)
  pass('顯示三項、移除後重整未復活、Email 完整十一項、LINE 前三項及其餘八項提示')
  start('清空取消／確認，及不指定品項的一般留言')
  page.once('dialog',dialog=>dialog.dismiss())
  await el('#iq-clear').click()
  assert.equal(await rows.count(),11)
  page.once('dialog',dialog=>dialog.accept())
  await el('#iq-clear').click()
  assert.equal(await rows.count(),0)
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('chia-lin.preview.inquiry.v1')),null)
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('chia-lin.preview.inquiry.v2')),null)
  await submit()
  await el('#iq-preview').waitFor()
  assert.match(await el('#iq-line strong').textContent(),/一般聯絡/)
  assert.equal(await el('#iq-line dd:first-of-type').textContent(),'請查收公司信箱。')
  assert.equal(await el('#iq-line li').count(),0)
  pass('取消保留原清單，確認後可單獨預覽留言')
  await size(1440)
  await checkPairs()
  start('已發布資料核對拒絕過期、重複與不合法數量')
  await open(catalogue('zh'),'catalog')
  const invalid = await page.evaluate(async () => {
    const p = ChiaCatalog.byCode.get('81')
    const good = {wpId:p.wpId,code:p.code,productId:p.productId,selectionVersion:p.selectionVersion,qty:1}
    const cases = [[{...good,qty:0}], [good,good], [{...good,wpId:ChiaCatalog.byCode.get('230').wpId}]]
    const codes=[]
    for (const items of cases) {
      const res=await fetch('/api/inquiry/',{
        method:'POST',mode:'same-origin',redirect:'error',credentials:'omit',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({nonce:'local',lang:'zh',website:'',items})
      })
      const result=await res.json()
      codes.push([res.status,result.success,Object.hasOwn(result,'data')])
    }
    return codes
  })
  assert.deepEqual(invalid,[[400,false,false],[400,false,false],[422,false,false]])
  pass('數量為零及重複選品回應 400，交叉套用同名品號的另一筆文章 ID 回應 422，未包含成功資料')
  for(const lang of ['zh','en']){
    start(lang+' 清單分頁、排序、詳情返回、分類與語言連結')
    await open(catalogue(lang)+'?size=24&page=2&catalog_order=brand','catalog')
    assert.equal(await el('#results article').count(),24)
    assert.equal(await el('#pages [aria-current]').innerText(),'2')
    const item = el('#results article a[data-product]').first()
    const code = await item.getAttribute('data-product')
    await item.click()
    await page.waitForFunction(()=>document.querySelector('#product .product-nav [data-return]')?.href.includes('catalog_page=2'))
    await el('#product .product-nav [data-return]').first().click()
    await el('#results article').first().waitFor()
    assert.equal(await el('#pages [aria-current]').innerText(),'2')
    assert.equal(await el('#results article').count(),24)
    assert.equal(await item.getAttribute('data-product'),code)
    assert.equal(await el('#order').inputValue(),'brand')
    const tree = await page.evaluate(()=>ChiaWP.catalog.tree)
    const leaf = tree.find(c=>c.parent && c.alternate)
    assert.ok(leaf)
    await open(leaf.url,'catalog')
    assert.equal(await el('#group').inputValue(),leaf.rootSlug)
    assert.equal(await el('#subgroup').inputValue(),leaf.slug)
    assert.equal(new URL(await el('#mast a.lang').first().getAttribute('href'),origin).pathname,new URL(leaf.alternate,origin).pathname)
    await el('#categories [data-category=""]').click()
    assert.equal(path(),catalogue(lang))
    await el('#order').selectOption('oldest')
    assert.equal(await item.getAttribute('data-product'),await page.evaluate(()=>ChiaCatalog.items.at(-1).code))
    await el('#pages [data-pg="2"]').first().click()
    assert.equal(new URL(page.url()).searchParams.get('catalog_page'),'2')
    await el('#query').fill('xx-empty-qa-xx')
    await el('[data-reset]').click()
    assert.equal(await el('#results article').count(),12)
    if(lang==='en'){
      await el('#results [data-pick]').first().click()
      await openList(1)
      await size(320)
      await capture('en-list-320','#panel')
      assert.doesNotMatch(await el('#panel').innerText(),/[\p{Script=Han}]/u)
      page.once('dialog',dialog=>dialog.accept())
      await el('#clearList').click()
      await el('#back').click()
    }
    pass('24 件第二頁可從詳情返回，分類對照另一語，改選後回到目錄網址，排序、分頁、空結果和重設正常')
  }
  start('網路與前台錯誤')
  assert.equal(net.external,0)
  assert.equal(net.blocked,0)
  assert.equal(net.contactFields,0)
  assert.deepEqual(report.errors,[])
  pass('僅同源 GET 與公開選品 POST，未發現非本機請求、夾帶聯絡欄位或前台腳本錯誤')
  report.result = '通過'
} catch (error) {
  report.result='未通過'
  report.failed=step
  console.error('未通過',step,error.message.slice(0,400), error.stack?.split('\n').find(line=>line.includes('inquiry-browser.mjs:')))
  process.exitCode=1
} finally {
  await browser.close()
  report.ended=stamp()
  writeFileSync(out+'browser.json',JSON.stringify(report,null,2)+'\n')
}
