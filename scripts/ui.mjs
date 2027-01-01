import {localBrowser,screenshot} from './browser.mjs'
import {session,base} from './local.mjs'
import {cloneState} from './load-lab.mjs'
import {importSite} from './site-cms.mjs'
import {resolve} from 'node:path'
import {lab,root,astro} from './runtime.mjs'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'

const result={start:new Date().toISOString(),ui:[],public:[],screenshots:[]}
const origin='http://localhost:4625'
const project=lab('full')
cloneState(project)
const config=resolve(project.dir,'astro.config.mjs')
const allow=[project.dir,resolve(root,'node_modules','@emdash-cms','admin','dist','styles.css')]
writeFileSync(config,readFileSync(config,'utf8').replace('server: { watch:', 'server: { fs: { allow: ' + JSON.stringify(allow) + ' }, watch:'))
const server=await astro(project,'dev',4625)
try {
const {browser,page}=await localBrowser(origin)
const api=await session({origin})
await importSite(api)
const content='/_emdash/admin/content/products'
const shot=async name=>{
  await page.waitForTimeout(500)
  await screenshot(page,name)
  result.screenshots.push(name)
}
let created
const slug='ui-lab-'+crypto.randomUUID().slice(0,8)
try{
  const list=(await api(base+'?limit=100&locale=zh-TW&q=AC42570100')).items
  const entry=list.find(i=>i.slug==='product-70')
  assert.equal(entry.data.nhi,'AC42570100')
  const fields=await api('/schema/collections/products/fields')
  result.flags=fields.items.filter(f=>['nhi','code','title_zh','title_en'].includes(f.slug))
    .map(({slug,searchable,indexed})=>({slug,searchable,indexed}))
  result.stats=await api('/search/stats')
  await api('/auth/me','POST',{action:'dismissWelcome'})
  await page.goto('/_emdash/api/auth/dev-bypass?redirect='+content)
  await page.waitForURL(url=>url.pathname===content)
  await page.locator('tbody tr').first().waitFor()
  await shot('products')
  const search=async (q,codes,name)=>{
    const input=page.getByPlaceholder(/搜尋.*商品/).first()
    const req=page.waitForResponse(r=>{
      const u=new URL(r.url())
      return u.pathname==='/_emdash/api/content/products'&&u.searchParams.get('q')===q
    })
    await input.fill(q)
    const response=await req
    const rows=(await response.json()).data.items.map(i=>i.data.code).sort()
    await page.waitForTimeout(450)
    const visible=(await page.locator('tbody tr').allInnerTexts()).map(row=>row.replace(/\s+/g,' ').trim())
    result.ui.push({q,rows,visible,expected:codes.sort(),status:response.status()})
    assert.deepEqual(rows,codes,q)
    assert.equal(visible.length,rows.length,q)
    if(name)await shot(name)
  }
  result.adminList=(await page.locator('body').innerText()).split('\n').filter(t=>t.includes('175'))
  await search('AC42570100',['70'],'nhi')
  await search('A038776100',['81','230'],'same-title')
  await search('Fluoxetine',['70'])
  const tab=key=>page.locator('[data-cl-section="'+key+'"]')
  const click=async key=>{
    if(key==='zh'||key==='en'){
      await page.locator('.cl-language select').selectOption(key)
      key='content'
    }
    if(key==='seo'){
      await click('basic')
      const button=page.locator('[data-cl-advanced] button')
      if(await button.getAttribute('aria-expanded')!=='true')await button.click()
      return
    }
    await tab(key).click()
    assert.equal(await tab(key).getAttribute('aria-selected'),'true')
  }
  const keys=['basic','images','content','packaging']
  const open=async id=>{
    await page.goto(content+'/'+id+'?locale=zh-TW')
    await tab('basic').waitFor({timeout:20000})
    await page.waitForTimeout(450)
  }
  const field=key=>page.locator('#field-'+key)
  await open(entry.id)
  assert.equal(await field('code').inputValue(),'70')
  result.groups={}
  for(const lang of ['zh','en'])for(const key of keys){
    await page.locator('.cl-language select').selectOption(lang)
    await click(key)
    result.groups[lang+key]=await page.locator('[data-editorial-field]:visible').evaluateAll(rows=>rows.map(e=>e.dataset.editorialField))
    await shot('tab-'+lang+key)
  }
  const names=Object.values(result.groups).flat()
  assert.equal(new Set(names).size,21)
  for(const lang of ['zh','en'])assert.deepEqual(result.groups[lang+'packaging'],['specification_'+lang])
  assert.equal(await page.locator('[data-editorial-field]').count(),29)
  assert.equal(await page.locator('[data-cl-section]').count(),keys.length)
  await open('new')
  await click('zh')
  await field('title_zh').fill('分區暫存檢查')
  await click('basic')
  await click('zh')
  assert.equal(await field('title_zh').inputValue(),'分區暫存檢查')
  await field('title_zh').fill('')
  await shot('new')
  const source=(await api(base+'/'+entry.id)).item
  const draft={...source.data,code:'TEST'+slug.slice(-6),title_zh:'分區驗證',title_en:'Section testing',english_enabled:false}
  const categories=source.references.categories.children.map(x=>x.id)
  created=(await api(base,'POST',{locale:'zh-TW',slug,data:draft,references:{categories,related:[]}})).item
  assert.equal(created.slug,slug)
  page.on('dialog',dialog=>dialog.accept())
  await open(created.id)
  result.edits=[]
  const staged={basic:['nhi','LAB175'],images:['alt_zh','本機分區圖片'],zh:['title_zh','分區驗證 175'],en:['title_en','Test bilingual 175'],packaging:['specification_zh','測試規格欄'],seo:['seo_title_en','Test 175 SEO']}
  for(const [k,[name,v]] of Object.entries(staged)){
    await page.locator('.cl-language select').selectOption(name.endsWith('_en')?'en':'zh')
    await click(k)
    await field(name).fill(v)
  }
  await click('images')
  for(const [k,[name,v]] of Object.entries(staged)){
    await page.locator('.cl-language select').selectOption(name.endsWith('_en')?'en':'zh')
    await click(k)
    assert.equal(await field(name).inputValue(),v)
  }
  const path='/_emdash/api'+base+'/'+created.id
  const saved=page.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==='PUT')
  await page.keyboard.press('Control+s')
  result.saved=(await saved).status()
  assert.equal(result.saved,200)
  await page.waitForTimeout(750)
  await open(created.id)
  for(const [k,[name,v]] of Object.entries(staged)){
    await page.locator('.cl-language select').selectOption(name.endsWith('_en')?'en':'zh')
    await click(k)
    assert.equal(await field(name).inputValue(),v)
    result.edits.push(name)
  }
  const fresh=(await api(base+'/'+created.id)).item
  assert.equal(fresh.status,'draft')
  for(const [, [key,v]] of Object.entries(staged))assert.equal(fresh.data[key],v)
  assert.deepEqual(fresh.data.gallery.map(x=>x.photo.id),source.data.gallery.map(x=>x.photo.id))
  assert.deepEqual(fresh.data.packs,source.data.packs)
  assert.deepEqual(fresh.references.categories.children.map(r=>r.id),categories)
  assert.equal(fresh.data.photo.id,source.data.photo.id)
  result.nonTextPreserved=true
  await page.goto('/_emdash/admin/content/product_categories')
  await page.locator('tbody tr').first().waitFor()
  await shot('category-admin')
  await page.goto('/_emdash/admin/media')
  await page.waitForTimeout(1200)
  await shot('media')
  const front=await browser.newContext({baseURL:origin,locale:'zh-TW',javaScriptEnabled:false,viewport:{width:1450,height:990}})
  await front.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
  const visitor=await front.newPage()
  for(const [path,name] of [['/','home'],['/products/','catalog-zh'],['/en/products/','catalog-en'],['/products/product-70/','detail-zh'],['/en/products/product-70/','detail-en'],['/categories/nervous/','category'],['/products/?size=12&page=2','page-2'],['/search/?q=AC42570100','nhi-front']]){
    const res=await visitor.goto(path)
    const data=await visitor.evaluate(()=>({title:document.title,canonical:document.querySelector('link[rel="canonical"]')?.href,alternates:[...document.querySelectorAll('link[hreflang]')].map(e=>e.hreflang),images:[...document.images].map(i=>i.naturalWidth)}))
    result.public.push({path,status:res.status(),...data})
    assert.equal(res.status(),200,path)
    await screenshot(visitor,name)
    result.screenshots.push(name)
  }
  result.completed=true
}finally{
  await browser.close()
  if(created?.slug===slug){
    const p=base+'/'+created.id
    const test=await api(p)
    assert.equal(test.item.slug,slug)
    assert.equal(test.item.status,'draft')
    await api(p,'DELETE')
    await api(p+'/permanent','DELETE')
    result.cleaned=true
  }
  await api('/auth/logout','POST',{})
  result.end=new Date().toISOString()
  writeFileSync('evidence/ui.json',JSON.stringify(result,null,2)+'\n')
  console.log(result.ui.length,'後台搜尋',result.public.length,'匿名頁面',result.screenshots.length,'截圖')
}
}finally{await server.close()}
