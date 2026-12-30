// Deliberately exercises the unmodified EmDash toolbar only on a fresh loopback clone.
import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {localBrowser} from './browser.mjs'
import {startFour} from './four-lab.mjs'

const folder = 'evidence/4b/visual/'
mkdirSync(folder,{recursive:true})
const report = {start:new Date(),complete:false,checks:[],writes:[],errors:[],screens:[]}
const {origin, api, server, project} = await startFour('visual',4616)
assert.equal(origin,'http://localhost:4616')
report.project = project.id
let browser, page
const save = () => writeFileSync(folder+'run.json',JSON.stringify(report,null,2)+'\n')
function check(name, pass, facts={}){
  console.log(name,pass,facts)
  report.checks.push({name,pass,...facts})
  assert.ok(pass,name)
}
const capture = async (name,tab=page)=>{
  await tab.evaluate(()=>document.fonts.ready)
  await tab.screenshot({path:folder+name+'.png',animations:'disabled',mask:[tab.getByText(/^(?:Dev Admin|dev@emdash\.local)$/)]})
  report.screens.push(name+'.png')
}
function trace(tab, role){
  tab.on('pageerror',e=>report.errors.push({role,type:e.name,message:e.message.split('?')[0].slice(0,120)}))
  tab.on('response',r=>{
    const path = new URL(r.url()).pathname, req = r.request()
    if (r.status()>=400) report.errors.push({role,path,status:r.status()})
    if(!path.includes('/content/') || !['PUT','POST'].includes(req.method()) || path.endsWith('/lock'))return
    const data = req.postDataJSON() || {}
    report.writes.push({role,method:req.method(),path,status:r.status(),fields:Object.keys(data.data||{}),
      rev:!!data._rev, skipRevision:!!data.skipRevision})
  })
}
const response = (tab, path, method='PUT') => tab.waitForResponse(r=>new URL(r.url()).pathname==='/_emdash/api'+path && r.request().method()===method,{timeout:15000})
const ref = field => '[data-emdash-ref*="'+field+'"]'
const text = async (tab,root,field,value,path,shot)=>{
  const target=root.locator(ref(field)).first()
  await target.click()
  await root.locator('[data-emdash-editing]').waitFor({timeout:12000})
  await target.fill(value)
  if(shot) await capture(shot,tab)
  const done=response(tab,path)
  await target.press('Enter')
  return (await done).status()
}
async function fieldPath(group,slug){
  const row=(await api('/content/'+group+'?limit=100')).items.find(i=>i.slug===slug)
  assert.ok(row && !row.draftRevisionId,group+' must have no pre-existing changes')
  return '/content/'+group+'/'+row.id
}
async function discard(path){
  const current=await api(path)
  await api(path+'/discard-draft','POST',{_rev:current._rev})
  assert.ok(!(await api(path)).item.draftRevisionId)
}
async function enable(tab,root){
  await root.locator('.emdash-tb-toggle-track').click()
  await root.locator('#emdash-toolbar[data-edit-mode=true]').waitFor()
  await tab.waitForTimeout(500)
}
async function anonymous(path,mark,shouldExist=false){
  const r=await fetch(origin+path)
  const html=await r.text()
  const controls=/id="emdash-toolbar"|data-emdash-ref=|emdash-inline-editor/.test(html)
  check('anonymous '+path.split('?')[0],r.ok && !controls && html.includes(mark)===shouldExist,
    {status:r.status,publicMarker:html.includes(mark),controls})
}
try {
  const home=await fieldPath('homepages','home'),privacy=await fieldPath('site_pages','pages')
  const article=await fieldPath('news','article-2516')
  const homeBefore=await api(home)
  const {context,...chrome}=await localBrowser(origin)
  ;({browser,page}=chrome)
  page.setDefaultTimeout(60000)
  report.chrome=browser.version()
  trace(page,50)
  await page.emulateMedia({reducedMotion:'reduce'})
  const noAuth=await fetch(origin+'/visual-lab/')
  check('workspace denies anonymous',noAuth.status===404,{status:noAuth.status})
  await page.goto('/_emdash/api/auth/dev-bypass?redirect=/visual-lab/')
  await page.waitForURL('**/visual-lab/')
  const frame=page.frameLocator('iframe')
  await enable(page,frame)
  await frame.locator(ref('heading_zh')).waitFor()
  await frame.locator(ref('heading_zh')).click()
  await frame.locator('[data-emdash-editing]').waitFor({timeout:12000})
  await frame.locator(ref('heading_zh')).fill('畫面預覽，尚未儲存')
  const before=(await api(home))._rev
  check('unsaved heading is local only',before===homeBefore._rev && await frame.locator('.emdash-tb-badge--unsaved').isVisible())
  await capture('01-unsaved')
  await page.keyboard.press('Escape')
  check('Escape cancels',await frame.locator(ref('heading_zh')).textContent()===homeBefore.item.data.heading_zh)
  const headline='穩定供應，草稿預覽'
  check('heading zh',await text(page,frame,'heading_zh',headline,home)===200)
  const current = await api(home)
  check('draft exists, live revision unchanged',!!current.item.draftRevisionId&&current.item.liveRevisionId===homeBefore.item.liveRevisionId&&current.item.data.heading_zh===headline)
  await anonymous('/?visual=edit',headline)
  await page.selectOption('#mode','draft')
  await frame.locator('h1:not([data-emdash-ref])').filter({hasText:'草稿預覽'}).waitFor()
  check('draft preview read-only',await frame.locator('[data-emdash-ref]').count()===0)
  await capture('02-preview')
  await page.selectOption('#mode','edit')
  await frame.locator(ref('heading_zh')).waitFor()
  await page.selectOption('#lang','en')
  await frame.locator(ref('heading_en')).waitFor()
  await page.click('#mobile')
  check('heading en',await text(page,frame,'heading_en','Steady supply, draft preview',home,'03-english-phone')===200)
  const pair=(await api(home)).item.data
  check('language pair preserved',pair.heading_zh===headline&&pair.heading_en==='Steady supply, draft preview')
  await page.click('#wide')
  await page.selectOption('#lang','zh')
  await frame.locator(ref('heading_zh')).waitFor()
  const aboutArrived=page.waitForEvent('framenavigated',f=>f.url().endsWith('#about'))
  await page.selectOption('#section','1')
  await (await aboutArrived).waitForLoadState('load')
  await frame.locator(ref('about_1_zh')).waitFor()
  await page.waitForTimeout(600)
  check('paragraph',await text(page,frame,'about_1_zh','這段文字僅供本機視覺編輯測試。',home)===200)
  check('no cross-section buttons',await frame.locator('#about .company-link,#area .company-link').count()===0)
  await frame.locator(ref('about_image_left')).click()
  await frame.locator('[data-action=browse]').click()
  const photo=frame.locator('.emdash-img-grid-item:not(.emdash-img-grid-item--selected)').first()
  await photo.waitFor()
  await frame.locator('.emdash-img-grid-item img').evaluateAll(images =>
    Promise.allSettled(images.slice(0,9).map(image=>image.decode())))
  await capture('04-image-picker')
  const imageSave=response(page,home)
  await photo.click()
  const imageStatus=(await imageSave).status()
  await page.waitForTimeout(300)
  const edited=(await api(home)).item.data
  check('image changed',imageStatus===200&&JSON.stringify(edited.about_image_left)!==JSON.stringify(homeBefore.item.data.about_image_left),{status:imageStatus})
  for(const k of ['slides','services','regions']) assert.deepEqual(edited[k],homeBefore.item.data[k])
  await discard(home)
  check('discard restores home',(await api(home)).item.data.heading_zh===homeBefore.item.data.heading_zh)
  await page.selectOption('#section','2')
  const rte=frame.locator('.emdash-inline-editor')
  await rte.waitFor({timeout:90000})
  check('privacy title',await text(page,frame,'privacy_title_zh','隱私權政策｜預覽',privacy)===200)
  await rte.locator('p').first().click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('Control+b')
  await page.keyboard.insertText('編輯示範')
  await page.keyboard.press('Shift+Home')
  await page.waitForTimeout(550)
  await capture('05-privacy-rich')
  const richSave=response(page,privacy)
  await rte.blur()
  const richStatus=(await richSave).status()
  const body=(await api(privacy)).item.data.privacy_body_zh
  const inserted=body.flatMap(block=>block.children||[]).find(span=>span.text?.includes('編輯示範'))
  check('privacy rich text',richStatus===200&&!!inserted,{status:richStatus,marks:inserted?.marks})
  await anonymous('/privacy-policy/?visual=edit','編輯示範')
  await discard(privacy)
  await page.selectOption('#section','3')
  const story=frame.locator('[data-item="2516"]')
  await story.waitFor()
  check('list title',await text(page,story,'title_zh','消息列表｜草稿測試',article,'06-news-list')===200)
  check('list publish hidden',!await frame.locator('#emdash-tb-publish').isVisible())
  await anonymous('/news/?visual=edit','消息列表｜草稿測試')
  await page.goto('/news-sample-5/?visual=edit')
  await page.locator('.emdash-inline-editor').waitFor()
  check('story sees list edit',await page.locator('.nr-story-head h1').textContent()==='消息列表｜草稿測試')
  const articleRte=page.locator('.emdash-inline-editor')
  await articleRte.locator('p').first().click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.insertText('單篇測試稿')
  const articleSave=response(page,article)
  await articleRte.blur()
  check('story body',(await articleSave).status()===200&&JSON.stringify((await api(article)).item.data.body_zh).includes('單篇測試稿'))
  await capture('07-news-detail')
  await anonymous('/news-sample-5/?visual=edit','單篇測試稿')
  await discard(article)
  report.complete=true
}catch(e){
  if(page)await capture('debug').catch(()=>{})
  console.error(e.message.split('\n').slice(0,10).join('\n'),e.stack.match(/visual4b\.mjs:\d+/g))
  process.exitCode=1
}finally{
  await browser?.close()
  await api('/auth/logout','POST',{}).catch(()=>{})
  await server.close()
  report.flags=server.flags()
  report.end=new Date()
  save()
}
