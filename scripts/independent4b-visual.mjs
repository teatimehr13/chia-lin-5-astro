// Open the handoff demo with a fresh browser and block all content writes.
import { localBrowser } from './browser.mjs'
import assert from 'node:assert/strict'
import { mkdirSync,writeFileSync } from 'node:fs'

const out='evidence/4b/independent/'
mkdirSync(out,{recursive:true})
const host='http://localhost:4616'
const {browser,context,page}=await localBrowser(host)
const audit={start:new Date(),chrome:browser.version(),denied:[],writes:[],checks:[],errors:[]}
const test=(check,ok,data={})=>{
  audit.checks.push({check,ok,...data})
  console.log(check,ok)
  assert.equal(ok,true,check)
}
const snap=name=>page.screenshot({path:out+'demo-'+name+'.jpg',type:'jpeg',quality:87,animations:'disabled'})
try {
  page.setDefaultTimeout(70000)
  await page.emulateMedia({reducedMotion:'reduce'})
  await context.route('**/*',route=>{
    const r=route.request()
    if(['GET','HEAD'].includes(r.method()))return route.fallback()
    audit.denied.push([r.method(),new URL(r.url()).pathname])
    return route.abort()
  })
  const guest=await fetch(host+'/visual-lab/',{redirect:'manual'})
  const source=await fetch(host+'/?visual=edit').then(r=>r.text())
  test('guest sees no workspace or editor',guest.status===404&&!/data-emdash-ref=|id="emdash-toolbar"/.test(source))
  page.on('pageerror',e=>audit.errors.push(['js',e.message.split('?')[0].slice(0,150)]))
  page.on('response',r=>{
    const info=[r.request().method(),r.status(),new URL(r.url()).pathname]
    if(r.status()>=400)audit.errors.push(info)
    if(!['GET','HEAD'].includes(info[0]))audit.writes.push(info)
  })
  page.on('console',m=>{if(m.type()==='error')audit.errors.push(['console',m.text().split('?')[0].slice(0,120)])})
  await page.goto('/_emdash/api/auth/dev-bypass?redirect=/visual-lab/')
  await page.waitForURL(host+'/visual-lab/')
  const f=page.frameLocator('iframe')
  await f.locator('.emdash-tb-toggle-track').click()
  await f.locator('#emdash-toolbar[data-edit-mode=true]').waitFor()
  const heading=f.locator('h1[data-emdash-ref*=heading_zh]')
  await heading.waitFor()
  await f.locator('#hero img[data-original]').first().evaluate(n=>n.decode())
  const before=await heading.textContent()
  await heading.click()
  await f.locator('[data-emdash-editing]').waitFor()
  await heading.fill('獨立驗收｜尚未儲存')
  await f.locator('.emdash-tb-badge--unsaved').waitFor()
  await snap('editing')
  await page.keyboard.press('Escape')
  test('typing then Escape restores home heading',before.length>0&&await heading.textContent()===before)
  await page.selectOption('#lang','en')
  await page.locator('#mobile').click()
  await f.locator('h1[data-emdash-ref*=heading_en]').waitFor()
  await f.locator('#hero img[data-original]').first().evaluate(n=>n.decode())
  const size=await page.locator('iframe').boundingBox()
  test('English heading at phone width',size.width===390,{width:size.width})
  await snap('phone')
  await page.selectOption('#mode','draft')
  await f.locator('h1:not([data-emdash-ref])').waitFor()
  test('draft preview is read-only',(await f.locator('[data-emdash-ref]').count())===0)
  await page.locator('#wide').click()
  await page.selectOption('#section','3')
  await f.locator('.nr-story').first().waitFor()
  await page.selectOption('#mode','edit')
  await f.locator('.nr-story h2[data-emdash-ref*=title_en]').first().waitFor()
  test('English list has independently editable article titles',(await f.locator('.nr-story h2[data-emdash-ref*=title_en]').count())>0)
  await snap('news')
  test('no content request submitted',audit.writes.length===0&&audit.denied.length===0)
  audit.complete=true
} catch(e){
  await snap('debug').catch(()=>{})
  audit.failure=e.message.split('?')[0].slice(0,160)
  console.log(audit.failure)
  process.exitCode=1
} finally {
  await browser.close()
  audit.end=new Date()
  writeFileSync(out+(audit.complete?'visual':'attempt-visual')+'.json',JSON.stringify(audit,null,2))
  console.log(audit.denied,audit.errors)
}
