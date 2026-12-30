// All mutations and browser sessions are confined to a new, disposable local copy.
import { startFour } from './four-lab.mjs'
import { localBrowser } from './browser.mjs'
import { seedMenus } from './nav4b-seed.mjs'
import { links } from './nav4b-links.mjs'
import { mkdirSync,writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const folder='evidence/4b/nav/'
mkdirSync(folder,{recursive:true})
const result={start:new Date(),done:false,checks:[],captures:[],errors:[],writes:[]}
const {origin,project,server,api:request}=await startFour('nav',4615)
assert.equal(origin,'http://localhost:4615')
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
    await admin.getByRole('menuitem',{name:/Add item inside|新增.*內/}).click()
  } else await button(admin,'Add items').click()
  await dialog().getByRole('combobox').first().click()
  await admin.getByRole('option',{name:'Custom link'}).click()
  await dialog().getByRole('textbox').first().fill(label)
  await dialog().locator('input[name=url]').fill(url)
  const item=await saved('POST','/header-zh/items',()=>dialog().getByRole('button',{name:/^(Add|新增).*1/}).click())
  await row(label).waitFor()
  return item
}
async function edit(item,label,url,newTab) {
  await button(admin,item.label).click()
  await dialog().getByRole('textbox').first().fill(label)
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
  await button(admin,/^(建立選單|Create Menu)$/).first().click()
  await dialog().getByRole('textbox').first().fill('Navigation trial')
  await dialog().getByRole('textbox').last().fill('nav-trial')
  await saved('POST','/menus',()=>dialog().locator('button[type=submit]').click())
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
  check('English independent of Chinese edits',await guest.locator('#mobile a[href="/en/contact-us/"]').isVisible()&&await guest.locator('#mobile ul').count()===0)
  await capture(guest,'09-english')
  await row(top.label).locator('[aria-haspopup="menu"]').click()
  await admin.getByRole('menuitem',{name:/刪除|Delete/}).click()
  await limit(saved('DELETE','/items/'+top.id,()=>button(admin,/^(刪除|Delete)$/).click()),'delete parent')
  await row(top.label).waitFor({state:'detached'})
  check('delete descendants and recover original header',await html('/')===before)
  await exerciseMenus()
  await links({api,origin,guest,check,capture,html})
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
