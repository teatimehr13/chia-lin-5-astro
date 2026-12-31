// Disposable copy only. Validate public behavior after real browser admin saves.
import assert from 'node:assert/strict'
import {writeFileSync,mkdirSync} from 'node:fs'
import {startFour} from './four-lab.mjs'
import {seedMenus} from './nav4b-seed.mjs'
import {localBrowser} from './browser.mjs'
import {migrateFour} from './four-migrate.mjs'
const dir='evidence/4d/integration/'
mkdirSync(dir,{recursive:true})
const report={started:new Date(),checks:[],errors:[],complete:false}
const save=()=>writeFileSync(dir+'test.json',JSON.stringify(report,null,2))
const step=(action,info)=>{report.checks.push({action,info});console.log(action);save()}
const {server,api,origin}=await startFour('bridge',4634,{version:'backup-4b/interactive'})
const {browser,context,page}=await localBrowser(origin)
const get=async(path,status=200)=>{
 const response=await fetch(origin+path)
 assert.equal(response.status,status,path)
 return response.text()
}
const data=async(path)=>JSON.parse((await get(path)).match(/window.ChiaWP=(.*?); const edition=/s)[1])
const index=async(locale)=>JSON.parse(await get(locale+'index.json'))
const cards=async(locale)=>JSON.parse(await get('/api/catalogue.json?lang='+(locale==='/en/'?'en':'zh')))
const assertOrder=async(locale,code)=>{
 const full=await index(locale)
 assert.equal(full[0].code,code)
 const item=full[0]
 assert.ok(item.categories.length>1)
 const current=(await data(locale+'products/')).catalog
 assert.equal(current.items[0].code,code)
 assert.equal((await cards(locale))[0].code,code)
 for(const {slug} of item.categories){
  const path=current.tree.find(t=>t.slug===slug).url
  const html=await get(path)
  assert.equal(html.match(/<article data-code="([^"]+)"/)?.[1],code,path)
 }
 for(const size of [12,24,48]){
  const html=await get(locale+'products/?size='+size+'&catalog_page=2')
  assert.equal(html.match(/<article data-code="([^"]+)"/)?.[1],full[size].code)
 }
 return {total:full.length,categories:item.categories.length}
}
page.setDefaultTimeout(45000)
page.on('pageerror',e=>report.errors.push(e.message.slice(0,200)))
page.on('console',msg=>{if(msg.type()==='error')report.errors.push(msg.text().slice(0,190))})
page.on('response',r=>{if(r.status()>=400)report.errors.push([new URL(r.url()).pathname,r.status()])})
try{
 await migrateFour(api)
 await seedMenus(api)
 const first=await index('/'),en=await index('/en/')
 assert.equal(first.length,176);assert.equal(en.length,175)
 assert.equal(first.at(-1).code,'123456')
 assert.ok(!en.some(row=>row.code==='123456'))
 assert.equal((await data('/products/')).catalog.tree.length,44)
 await get('/en/drug/'+encodeURIComponent(first.at(-1).slug)+'/',404)
 const site=await get('/sitemap.xml')
 assert.ok(!site.includes('/en/drug/'+encodeURIComponent(first.at(-1).slug)+'/'))
 step('live copy + English exclusion',{zh:first.length,en:en.length})
 const counts={}
 for(const path of ['/','/contact/','/news/','/privacy-policy/','/en/','/en/latest-news/']){
   counts[path]=(await data(path)).catalog.items.length
   assert.equal(counts[path],path==='/'||path==='/en/'?8:0)
 }
 step('only featured product summaries on home and none on content',counts)
 await page.goto('/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin/content/products')
 const anchor=page.locator('#chia-order')
 await anchor.waitFor()
 const start=page.getByRole('button',{name:'開始使用',exact:true})
 await page.locator('tbody tr').first().waitFor()
 if(await start.isVisible())await start.click()
 const listURL=page.url()
 await page.screenshot({path:dir+'order-entry.png'})
 await anchor.click()
 const panel=page.locator('[data-cl-order]')
 await panel.locator('tbody tr').nth(19).waitFor()
 assert.equal(page.url(),listURL)
 assert.equal(context.pages().length,1)
 assert.equal(await page.locator('table:visible').count(),1)
 const choice=first.slice(125).find(p=>p.categories.length>1&&en.some(e=>e.code===p.code))
 const entry=panel.locator('[data-slug="'+choice.slug+'"]')
 await panel.locator('[type=search]').fill(choice.code)
 await entry.locator('.rank-number').click()
 await entry.getByText('移至最前').click()
 await page.getByRole('button',{name:'儲存順序'}).click()
 await panel.locator('dialog .primary').click()
 await panel.waitFor({state:'detached'})
 await anchor.waitFor()
 assert.equal(page.url(),listURL)
 assert.equal(context.pages().length,1)
 step('admin list > move to first > published',{oldPosition:first.indexOf(choice)+1,code:choice.code})
 for(const path of ['/','/en/'])step(path+' sorted before paging + membership + search',await assertOrder(path,choice.code))
 const p='/content/products/'+choice.slug
 const record=await api(p)
 const path='/content/products/'+record.item.id
 const mutate=async(action,payload={})=>{
   const {_rev}=await api(path)
   await api(path+action,'POST',{...payload,_rev})
 }
 await api(path,'PUT',{data:{rank:99999},_rev:record._rev})
 assert.equal((await index('/'))[0].code,choice.code)
 await mutate('/discard-draft')
 await mutate('/unpublish')
 for(const locale of ['/','/en/']){
   assert.ok(!(await cards(locale)).some(row=>row.code===choice.code))
   const selected=JSON.parse(await get('/api/catalogue.json?lang='+(locale==='/'?'zh':'en')+'&code='+encodeURIComponent(choice.code)))
   assert.equal(selected.length,0)
   const url=(locale==='/'?first:en).find(r=>r.code===choice.code).url
   await get(url,404)
 }
 await mutate('/publish')
 assert.equal((await index('/'))[0].code,choice.code)
 step('rank draft withheld, discard, withdraw and republish')
 const pending=await api('/content/news/article-2729')
 assert.ok(pending.item.draftRevisionId)
 assert.deepEqual(report.errors,[])
 report.complete=true
}finally{
 await browser.close()
 await api('/auth/logout','POST',{}).catch(()=>{})
 await server.close()
 report.finished=new Date();save()
}
