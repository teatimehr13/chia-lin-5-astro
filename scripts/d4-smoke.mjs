// Inspect the long-lived local copy without submitting any editorial action.
import {localBrowser} from './browser.mjs'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const origin='http://localhost:4799', home=new URL(origin)
const start=new Date(), out={start,path:home.origin,success:false,checks:{},errors:[],changes:[]}
const {page,browser,context}=await localBrowser(origin)
page.setDefaultTimeout(50000)
page.on('pageerror',e=>out.errors.push(e.message.slice(0,100)))
page.on('request',r=>{
 const u=new URL(r.url())
 if(!['GET','HEAD'].includes(r.method())&&/^\/_emdash\/api\/(content|menus|media|revisions)\b/.test(u.pathname))
    out.changes.push([r.method(),u.pathname.split('/').slice(0,4).join('/')])
})
const shot=name=>page.screenshot({path:'evidence/5/studio-'+start.getTime()+'-'+name+'.png',animations:'disabled',
 mask:[page.getByText(/^(?:Dev Admin|dev@emdash\.local)$/)]})
try {
 for(const [path,n] of [['/index.json',176],['/en/index.json',175],['/sitemap.xml',466]]){
  const r=await fetch(origin+path,{redirect:'manual'})
  assert.equal(r.status,200)
  const count=path.includes('xml')?(await r.text()).split('<loc>').length-1:(await r.json()).length
  out.checks[path]=count
  assert.equal(count,n)
 }
 for(const path of ['/.local/studio.json','/evidence/5/origin.json','/ops/cloud-inputs.json','/scripts/d4-local.mjs','/PHASE-5-REPORT.md']){
  const r=await fetch(origin+path,{redirect:'manual'})
  out.checks[path]=r.status
  assert.ok([403,404].includes(r.status))
 }
 for(const path of ['/','/en/','/products/','/news/','/contact/','/en/contact-us/']){
  const r=await page.goto(path)
  out.checks[path]=r.status()
  assert.equal(r.status(),200)
  await page.waitForTimeout(420)
  if(path==='/')await shot('home')
  if(path.includes('/contact')){
    await page.locator('#iq-simulate:enabled').waitFor()
    assert.equal(await page.locator('#request').getAttribute('data-mode'),'mock')
    out.checks[path+'mode']='mock'
  }
 }
 const path='/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin/content/products'
 await page.goto(path)
 await page.waitForURL(/\/_emdash\/admin\/content\/products/)
 await page.locator('[data-cl-products] #chia-order').waitFor()
 await page.locator('tbody tr').nth(1).waitFor()
 out.checks.admin=[new URL(page.url()).pathname,await page.locator('tbody tr').count()]
 await shot('admin')
 for(const col of ['products','product_categories','news_categories']){
  const r=await page.goto('/catalog-order/?collection='+col)
  assert.equal(r.status(),200)
  if(col==='products'){
    await page.getByRole('button',{name:'調整順序'}).click()
    const seen=new Set()
    do {
      const rows=await page.locator('tr[data-slug]').evaluateAll(nodes=>nodes.map(n=>n.dataset.slug))
      for(const slug of rows){ assert.ok(!seen.has(slug)); seen.add(slug) }
      if(await page.getByLabel('下一頁').isDisabled()) break
      await page.getByLabel('下一頁').click()
    } while(seen.size<176)
    assert.equal(seen.size,176)
    out.checks[col]=seen.size
    await page.getByLabel('第一頁').click()
    await shot('sort')
    continue
  }
  const handles=page.locator('.row[data-slug] button.grip')
  await handles.first().waitFor()
  out.checks[col]=await handles.count()
  if(col==='product_categories'){
    const levels=page.locator('select[aria-label="排序層級"]')
    const keys=await levels.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value))
    const groups=new Set()
    for(const key of keys) {
      await levels.selectOption(key)
      await handles.first().waitFor()
      const rows=await page.locator('.row[data-slug]').evaluateAll(nodes=>nodes.map(n=>n.dataset.slug))
      for(const slug of rows){ assert.ok(!groups.has(slug)); groups.add(slug) }
    }
    out.checks.parentCount=out.checks[col]
    out.checks[col]=groups.size
  }
  assert.equal(out.checks[col],{products:176,product_categories:44,news_categories:4}[col])
 }
 assert.deepEqual(out.changes,[])
 assert.deepEqual(out.errors,[])
 out.success=true
} catch(e) {
 await shot('debug').catch(()=>{})
 out.failure=e.message.slice(0,200)
 throw e
} finally {
 await context.close()
 await browser.close()
 out.end=new Date()
 console.log(out)
 writeFileSync('evidence/5/studio-'+start.getTime()+'.json',JSON.stringify(out,null,2))
}
