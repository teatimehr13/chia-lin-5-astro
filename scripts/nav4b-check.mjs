// All mutations and browser sessions are confined to a new, disposable local copy.
import { startFour } from './four-lab.mjs'
import { localBrowser } from './browser.mjs'
import { seedMenus } from './nav4b-seed.mjs'
import { links } from './nav4b-links.mjs'
import { mkdirSync,writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const pairedOnly=process.argv.includes('--paired')
const folder=pairedOnly?'.local/A12-menus/':'evidence/4b/nav/'
mkdirSync(folder,{recursive:true})
const result={start:new Date(),done:false,checks:[],captures:[],errors:[],writes:[]}
const port=pairedOnly?4714:4615
const {origin,project,server,api:request}=await startFour('nav',port)
assert.equal(origin,'http://localhost:'+port)
result.run=project.id
async function limit(promise,where) {
  let timeout
  try {
    return await Promise.race([promise,new Promise((_,reject)=>{
      timeout=setTimeout(()=>reject(Error('No response for '+where)),25000)
    })])
  } finally {clearTimeout(timeout)}
}
const api=(path,method,data)=>limit(request(path,method,data),path)
const save=()=>writeFileSync(folder+'run.json',JSON.stringify(result,null,2)+'\n')
const check=(test,ok,detail={})=>{
  console.log(test,Boolean(ok),detail)
  result.checks.push({test,ok:Boolean(ok),detail})
  save()
  assert.ok(ok,test)
}
const monitor=(tab,kind)=>{
  tab.on('response',res=>{
    const path=new URL(res.url()).pathname, method=res.request().method(), status=res.status()
    if(status>=400)result.errors.push({kind,path,status})
    if(method!=='GET'&&path.startsWith('/_emdash/api/menus')) {result.writes.push({method,path,status});save()}
  })
  tab.on('pageerror',err=>result.errors.push({kind,error:err.message.split('?')[0].slice(0,140)}))
  tab.on('console',m=>{if(m.type()==='error')result.errors.push({kind,file:m.location().url.split('?')[0],console:m.text().split('?')[0].slice(0,140)})})
  tab.on('requestfailed',req=>{if(req.failure()?.errorText!=='net::ERR_ABORTED')result.errors.push({kind,path:new URL(req.url()).pathname,error:req.failure()?.errorText})})
  tab.setDefaultTimeout(14000)
}
const capture=async (tab,name)=>{
  await tab.evaluate(()=>document.fonts.ready)
  await tab.screenshot({path:folder+name+'.png',animations:'disabled',
    mask:[tab.getByText(/^(?:Dev Admin|dev@emdash\.local)$/)]})
  result.captures.push(name+'.png')
}
async function html(path) {
  const res=await fetch(origin+path,{signal:AbortSignal.timeout(25000)})
  const body=await res.text()
  assert.equal(res.status,200,'GET '+path+': '+body.slice(0,180))
  return body.match(/<header id="mast"[\s\S]*?<\/header>/)?.[0]
}
const menus='/_emdash/admin/menus'
let browser, admin, guest
const button=(area,name)=>area.getByRole('button',{name,exact:true})
const dialog=()=>admin.getByRole('dialog')
const row=label=>admin.locator('[data-menu-item-id]').filter({has:button(admin,label)})
const read=async lang=>(await api('/menus/header-'+lang)).items.sort((a,b)=>a.sortOrder-b.sortOrder)
const saved=async(method,suffix,action)=>{
  const [r]=await Promise.all([
    admin.waitForResponse(r=>r.request().method()===method&&new URL(r.url()).pathname.endsWith(suffix)),action()
  ])
  assert.ok(r.ok(),method+' '+suffix+' '+r.status())
  if (method!=='DELETE') return (await limit(r.json(),suffix)).data
}
async function custom(label,url,parent) {
  if(parent){
    await row(parent).locator('[aria-haspopup="menu"]').click()
    await admin.getByRole('menuitem',{name:/Add item inside|新增.*內|新增子項目/}).click()
  } else await button(admin,'新增項目').click()
  await dialog().getByRole('combobox').first().click()
  await admin.getByRole('option',{name:'自訂連結'}).click()
  await dialog().getByRole('textbox').first().fill(label)
  await dialog().locator('input[name=labelEn]').fill('EN-'+label)
  await dialog().locator('input[name=url]').fill(url)
  const item=await saved('POST','/header-zh/items',()=>dialog().getByRole('button',{name:/^(Add|新增).*1/}).click())
  await row(label).waitFor()
  return item
}
async function edit(item,label,url,newTab) {
  await button(admin,item.label).click()
  await dialog().getByRole('textbox').first().fill(label)
  await dialog().locator('input[name=labelEn]').fill('EN-'+label)
  await dialog().locator('input[name=url]').fill(url)
  if(newTab)await dialog().getByRole('switch').click()
  await capture(admin,'03-edit')
  const edited=await saved('PUT','/items/'+item.id,()=>dialog().locator('button[type=submit]').click())
  await row(label).waitFor()
  return edited
}
async function drag(label,index) {
  const from=await row(label).locator('[data-drag-handle]').boundingBox()
  const to=await admin.locator('[data-menu-item-id]').nth(index).boundingBox()
  const x=from.x+from.width/2
  await admin.mouse.move(x,from.y+from.height/2)
  await admin.mouse.down()
  await admin.mouse.move(x,to.y+to.height/2,{steps:23})
  await admin.locator('[data-drop-line]').waitFor()
  await capture(admin,'04-drag')
  await saved('POST','/header-zh/reorder',()=>admin.mouse.up())
}
async function exerciseMenus() {
  await admin.goto(menus)
  await button(admin,'建立頁尾選單').first().click()
  await saved('POST','/menus',()=>dialog().locator('button[type=submit]').click())
  await button(admin,'新增項目').first().waitFor()
  check('create both footer menus', (await api('/menus')).filter(m=>m.name.startsWith('footer-')).length===2)
  await button(admin,'新增項目').first().click()
  await dialog().getByRole('combobox').first().click()
  check('seven sources', (await admin.getByRole('option').allTextContents()).join('|')==='網站頁面|首頁區塊|藥品分類|商品|消息分類|最新消息|自訂連結')
  await admin.getByRole('option',{name:'首頁區塊'}).click()
  await dialog().getByText('服務據點',{exact:true}).first().click()
  await capture(admin,'10-sections')
  await saved('POST','/footer-zh/items',()=>dialog().getByRole('button',{name:/^(Add|新增).*1/}).click())
  await row('服務據點').waitFor()
  check('add explicit location link', (await api('/menus/footer-en')).items[0]?.customUrl==='/#area')
  await api('/menus','POST',{name:'nav-trial',label:'Navigation trial',locale:'zh-TW'})
  await admin.goto(menus+'/nav-trial')
  await button(admin,/重新命名選單|Rename menu/).click()
  await dialog().getByRole('textbox').fill('測試選單')
  await saved('PUT','/menus/nav-trial',()=>dialog().locator('button[type=submit]').click())
  await admin.getByRole('heading',{name:'測試選單'}).waitFor()
  await admin.goto(menus)
  await admin.locator('li').filter({has:admin.locator('a[href*="menus/nav-trial"]')}).locator('[aria-haspopup="menu"]').last().click()
  await admin.getByRole('menuitem',{name:/刪除|Delete/}).click()
  await saved('DELETE','/menus/nav-trial',()=>button(admin,/^(刪除|Delete)$/).click())
  check('native menu create, rename and delete',!(await api('/menus')).some(m=>m.name==='nav-trial'))
}
async function exerciseSources() {
  const path=origin+'/_emdash/api/menus/header-zh'
  const headers={origin,'X-EmDash-Request':'1','X-Chia-Menu':'read'}
  const send=(tab,method,suffix,version,data)=>tab.context().request.fetch(path+suffix,
    {method,headers:{...headers,'X-Chia-Menu':version},data,maxRedirects:0})
  const request=async()=>await send(admin,'GET','','read')
  const initial=await request(),snapshot=(await initial.json()).data.items
  const version=initial.headers()['x-chia-menu']
  assert.ok(version)
  const added={type:'custom',label:'測試',labelEn:'Test',customUrl:'/'}
  const refused=await send(guest,'POST','/items',version,added)
  check('anonymous paired writes are denied',[401,403].includes(refused.status()))
  await admin.setViewportSize({width:390,height:844})
  // An existing English bookmark must reach the same bilingual editor.
  await admin.goto(menus+'/header-en')
  await button(admin,'新增項目').first().click()
  const picker=admin.getByRole('dialog',{name:'新增項目'})
  await picker.getByRole('textbox',{name:'搜尋'}).fill('Privacy')
  await picker.getByRole('checkbox',{name:'首頁',exact:true}).waitFor({state:'hidden'})
  await picker.getByRole('checkbox',{name:'隱私權政策'}).click()
  await capture(admin,'12-pages-mobile')
  const source=async name=>{
    await picker.getByRole('combobox').first().click()
    await admin.getByRole('option',{name,exact:true}).click()
    await picker.getByRole('checkbox').first().waitFor()
  }
  await source('首頁區塊')
  await picker.getByRole('checkbox',{name:'服務據點'}).click()
  for(const name of ['藥品分類','商品','消息分類','最新消息']){
    await source(name)
    await picker.getByRole('checkbox').first().click()
  }
  await capture(admin,'13-batch-mobile')
  await button(picker,'新增 6 項').click()
  await picker.waitFor({state:'hidden'})
  await row('隱私權政策').waitFor()
  await capture(admin,'14-menu-mobile')
  const stale=await send(admin,'POST','/items',version,added)
  check('outdated paired writes are denied',stale.status()===409)
  const entries=(await request())
  const created=(await entries.json()).data.items.filter(i=>!snapshot.some(s=>s.id===i.id))
  check('batch add to both menus',created.length===6&&created.every(i=>i.labelEn)&&
    (await read('en')).length===snapshot.length+6)
  const zh=await html('/'),en=await html('/en/')
  check('added location, privacy and topic use public per-language routes',
    zh.includes('href="/#area"')&&en.includes('href="/en/#area"')&&
    zh.includes('/privacy-policy/')&&en.includes('/en/privacy/')&&
    zh.includes('/news/category/')&&en.includes('/en/latest-news/category/'))
  for(const url of ['/','/en/']){
    await guest.goto(url)
    await guest.locator('#hamburger').click()
    await guest.locator('#mobile a[href="'+url+'#area"]').click()
    // The approved site handles same-page anchor clicks with moveTo().
    await guest.waitForFunction(()=>{
      const top=document.querySelector('#area')?.getBoundingClientRect().top
      return scrollY>0&&top>=0&&top<innerHeight/2&&document.querySelector('#mobile').hidden
    })
    await capture(guest,url==='/'?'15-location-zh':'16-location-en')
  }
  let next=entries.headers()['x-chia-menu']
  for(const row of created){
    const r=await send(admin,'DELETE','/items/'+row.id,next)
    assert.equal(r.status(),200)
    next=r.headers()['x-chia-menu']
  }
  check('only the explicitly added location was public',!(await html('/')).includes('href="/#area"')&&
    !(await html('/en/')).includes('href="/en/#area"')&&next===version)
}
try {
  const before=await html('/')
  const initial=await seedMenus(api)
  const second=await seedMenus(api)
  check('seed once, repeat safely, original visitor markup',second.length===0&&before===await html('/'),{initial,second})
  const start=await localBrowser(origin)
  browser=start.browser
  admin=start.page
  result.chrome=browser.version()
  monitor(admin,'admin')
  guest=await browser.newPage({locale:'zh-TW',baseURL:origin,reducedMotion:'reduce',viewport:{width:1440,height:900}})
  await guest.route('**/*',route=>{
    const u=new URL(route.request().url())
    return u.origin===origin||['data:','blob:'].includes(u.protocol)?route.continue():route.abort()
  })
  monitor(guest,'public')
  await admin.goto('/_emdash/api/auth/dev-bypass?redirect='+menus,{timeout:90000})
  await admin.locator('a[href*="/menus/header-zh"]').first().waitFor({timeout:90000})
  await capture(admin,'01-menus')
  await admin.locator('a[href*="/menus/header-zh"]').first().click()
  await admin.locator('[data-drag-handle]').first().waitFor()
  await capture(admin,'02-native')
  const top=await custom('資訊服務','/privacy-policy/')
  const child=await custom('外部資源','https://example.org/',top.label)
  const changed=await edit(child,'參考網站','https://example.org/public',true)
  const grandchild=await custom('消息一覽','/news/',changed.label)
  const latest=(await read('zh')).find(item=>item.id===child.id)
  check('add, edit URL, new tab, three levels',latest.label==='參考網站'&&latest.customUrl==='https://example.org/public'&&
    latest.target==='_blank'&&latest.parentId===top.id&&grandchild.parentId===child.id)
  await drag(top.label,0)
  await admin.reload()
  await row(top.label).waitFor()
  check('native mouse reorder persists on reload',(await read('zh'))[0].id===top.id&&await row(grandchild.label).getAttribute('data-depth')==='2')
  await capture(admin,'05-tree')
  await guest.goto('/')
  await guest.locator('.nav-parent summary').click()
  await guest.locator('.nav-parent ul ul a').waitFor()
  const external=guest.locator('.nav-parent a[target=_blank]')
  check('desktop visitor sees edited links and safe external attributes',
    await guest.locator('.rail nav > :first-child a').first().getAttribute('href')==='/privacy-policy/'&&
    await external.getAttribute('href')===changed.customUrl&&await external.getAttribute('rel')==='noopener noreferrer'&&
    await guest.locator('.nav-parent ul ul a').getAttribute('href')==='/news/')
  await capture(guest,'06-desktop')
  await guest.keyboard.press('Escape')
  check('Escape closes panel',await guest.locator('.nav-parent ul').first().isHidden())
  await guest.locator('#browse').hover()
  await guest.locator('#mega').waitFor()
  check('mega categories generated',await guest.locator('#catalogLinks > a').count()>1)
  await capture(guest,'07-mega')
  await guest.setViewportSize({width:390,height:844})
  await guest.locator('#hamburger').click()
  await guest.locator('#mobile ul ul a').waitFor()
  await capture(guest,'08-mobile')
  await guest.locator('#mobile ul ul a').click()
  await guest.waitForURL('**/news/')
  check('mobile third level opens news',await guest.locator('#mast .lang').getAttribute('href')==='/en/latest-news/')
  await guest.locator('#hamburger').click()
  await guest.locator('#mobile a[href="/en/latest-news/"]').click()
  await guest.waitForURL('**/en/latest-news/')
  await guest.locator('#hamburger').click()
  check('English shares order and hierarchy with own labels and URLs',await guest.locator('#mobile a[href="/en/contact-us/"]').isVisible()&&
    await guest.locator('#mobile ul ul a').getAttribute('href')==='/en/latest-news/'&&
    (await read('en'))[0].label==='EN-資訊服務'&&await guest.locator('#mobile a[target=_blank]').textContent()==='EN-參考網站')
  await capture(guest,'09-english')
  await row(top.label).locator('[aria-haspopup="menu"]').click()
  await admin.getByRole('menuitem',{name:/刪除|Delete/}).click()
  await limit(saved('DELETE','/items/'+top.id,()=>button(admin,/^(刪除|Delete)$/).click()),'delete parent')
  await row(top.label).waitFor({state:'detached'})
  check('delete descendants and recover original header',await html('/')===before)
  await exerciseMenus()
  await exerciseSources()
  if(!pairedOnly)await links({api,origin,guest,check,capture,html})
  check('no console, HTTP or page errors',!result.errors.length,{errors:result.errors})
  result.done=true
}catch(e) {
  result.failure=e.message.split('\n')[0].slice(0,220)
  save()
  if(admin)console.log((await admin.locator('main').ariaSnapshot({timeout:1500}).catch(()=>'' )).slice(-1600),
    await dialog().ariaSnapshot({timeout:1200}).catch(()=>''))
  throw e
}finally{
  result.end=new Date()
  result.flags=server.flags()
  save()
  await browser?.close()
  await api('/auth/logout','POST',{}).catch(()=>{})
  await server.close()
}
