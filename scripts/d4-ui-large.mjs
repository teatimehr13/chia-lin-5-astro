// A real paginated catalogue, with only the named read faults simulated by Chrome.
import {startFour} from './four-lab.mjs'
import {adminPage,localBrowser} from './browser.mjs'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {compareRank} from '../src/sorting/rank.ts'
const out={started:new Date(),checks:[],faults:[],issues:[]}
const {api,origin,server,project}=await startFour('ui',4654)
const prefix='evidence/4d/ui-large-'+project.id
out.lab=project.id
const save=()=>writeFileSync(prefix+'.json', JSON.stringify(out,null,2))
const check=(name,value,details)=>{console.log(name,value,details);out.checks.push({name,ok:!!value,details});save();assert.ok(value,name)}
let browser,page
const capture=async name=>page.screenshot({path:prefix+'-'+name+'.png',animations:'disabled'})
const base='/content/news_categories'
try {
  await api('/auth/me','POST',{action:'dismissWelcome'})
  for(let i=0;i<98;i++){
    const {item}=await api(base,'POST',{slug:'lab-'+i,locale:'zh-TW',data:{title_zh:'測試分類 '+i,rank:98-i}})
    const path=base+'/'+item.id
    await api(path+'/publish','POST',{_rev:(await api(path))._rev})
  }
  const first=await api(base+'?status=published&locale=zh-TW&limit=100')
  const second=await api(base+'?status=published&locale=zh-TW&limit=100&cursor='+encodeURIComponent(first.nextCursor))
  const all=[...first.items,...second.items]
  check('two pages via REST',first.items.length===100 && second.items.length===2 && new Set(all.map(t=>t.id)).size===102)
  const article=(await api('/content/news/article-2516')).item
  const news='/content/news/'+article.id
  const next=(await api('/content/news/article-2512')).item
  ;({browser,page}=await localBrowser(origin))
  out.chrome=browser.version()
  page.setDefaultTimeout(16000)
  page.on('pageerror',e=>out.issues.push(e.message.slice(0,160)))
  await adminPage(page)
  const pending=Promise.withResolvers(), release=Promise.withResolvers()
  let mode='broken'
  await page.route('**/_emdash/api/content/news_categories?*',async route=>{
    if(!new URL(route.request().url()).searchParams.has('cursor') || mode==='pass')return route.continue()
    out.faults.push(mode)
    if(mode==='broken')return route.fulfill({status:503,json:{success:false}})
    if(mode==='delay'){pending.resolve();await release.promise;return route.abort().catch(()=>{})}
    const original=await route.fetch()
    const json=await original.json()
    json.data.items=json.data.items.filter(t=>t.slug!=='shipping')
    return route.fulfill({response:original,json})
  })
  await page.goto('/_emdash/admin'+news+'?locale=zh-TW')
  const topic=page.locator('[data-cl-topics]'), select=topic.locator('select')
  const retry=topic.getByRole('button',{name:'重新讀取'})
  const shipped=select.locator('option[value=shipping]:not(:disabled)')
  await topic.locator('[role=alert]').waitFor()
  check('failure on second page, no partial results', await select.isDisabled() && await select.inputValue()==='shipping' && await select.locator('option').count()===2)
  mode='pass'
  await retry.click()
  await shipped.waitFor({state:'attached'})
  const options=await select.locator('option').evaluateAll(options=>options.map(o=>o.value))
  const expected=['-',...all.map(t=>({...t.data,slug:t.slug})).sort(compareRank).map(t=>t.slug)]
  assert.deepEqual(options,expected)
  check('all sorted plus unclassified',options.length===103,options.length)
  check('no retry after success',await retry.count()===0)
  if(second.items.some(t=>t.slug==='shipping')){
    mode='missing'
    await page.reload()
    await select.locator('option:disabled').filter({hasText:'目前未發布'}).waitFor({state:'attached'})
    check('missing published option stays selected',await select.inputValue()==='shipping')
  }
  mode='delay'
  await page.reload()
  await Promise.race([pending.promise,page.waitForTimeout(7000).then(()=>{throw Error('second page not requested')})])
  await page.locator('a[href*="/content/news"]:not([href*="news_categories"])').first().click()
  await page.locator('tbody tr').first().waitFor()
  mode='pass'
  await page.locator('a[href*="/content/news/'+next.id+'"]').first().click()
  await shipped.waitFor({state:'attached'})
  release.resolve()
  await page.waitForTimeout(350)
  check('late read from previous entry ignored',await select.inputValue()===(next.data.topic_key || next.data.topics[0].key) && await select.locator('option').count()===103)
  const product=(await api('/content/products/product-70')).item
  const path='/content/products/'+product.id
  await page.setViewportSize({width:390,height:844})
  await page.goto('/_emdash/admin'+path+'?locale=zh-TW')
  await page.getByRole('button',{name:'Show settings'}).click()
  const panel=page.locator('[data-emdash-outside=terms]')
  const choose=panel.locator('button[aria-label^="選擇"]')
  await choose.click()
  const cat=page.locator('[role=group][aria-label*="藥品分類"]')
  await cat.locator('[role=checkbox][aria-disabled=true]').first().waitFor()
  await capture('390')
  const dimensions=await cat.evaluate(n=>[n.scrollWidth,n.clientWidth,document.documentElement.scrollWidth,innerWidth])
  check('390px picker fits',dimensions[0]<=dimensions[1]+1 && dimensions[2]<=dimensions[3]+1,dimensions)
  await page.keyboard.press('Escape')
  await cat.waitFor({state:'detached'})
  await page.route('**/_emdash/api/taxonomies/chia_medicine/terms?*',r=>r.fulfill({status:503,json:{success:false}}),{times:1})
  await choose.click()
  await page.locator('.cl-category-status:visible').waitFor()
  check('read fault locks old category selections',await cat.evaluate(el=>el.inert) && await panel.locator('[role=listitem]').count()===product.data.categories.length)
  await page.keyboard.press('Escape')
  await cat.waitFor({state:'detached'})
  await choose.click()
  await cat.locator('[role=checkbox][aria-disabled=true]').first().waitFor()
  check('reads did not write draft', (await api(path)).item.version===product.version && (await api(news)).item.version===article.version)
  check('no browser exception',out.issues.length===0)
  out.passed=true
} catch(e){
  out.error=e.message.slice(0,550)
  if(page) await capture('failure').catch(()=>{})
  throw e
} finally {
  await browser?.close()
  await api('/auth/logout','POST',{}).catch(()=>{})
  await server.close()
  out.finished=new Date()
  save()
}
