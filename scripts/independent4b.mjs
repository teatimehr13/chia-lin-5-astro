import {startFour} from './four-lab.mjs'
import {seedMenus} from './nav4b-seed.mjs'
import {localBrowser} from './browser.mjs'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import paths from '../src/site/paths.json' with {type:'json'}

const folder='evidence/4d/browser/'
mkdirSync(folder,{recursive:true})
const report={start:new Date(),checks:[],errors:[],aborted:[],screens:[],changes:[],failed:[],steps:[],ready:false}
const {server,api,origin,project}=await startFour('verify',4641,{version:'backup-4b/interactive'})
assert.equal(origin,'http://localhost:4641')
report.project=project.id
const only=process.argv.slice(2)
const now=()=>new Date()
const serialize=()=>JSON.stringify(report,null,2)
const save=()=>writeFileSync(folder+'run'+(only.length?'-'+only.join('-'):'')+'.json',serialize())
const check=(name,pass,details={})=>{
  report.checks.push({name,pass,...details})
  console.log(name,pass,details)
  save()
  assert.equal(pass,true,name)
}
const capture=async(p,key)=>{
  await p.evaluate(()=>document.fonts.ready)
  await p.screenshot({type:'jpeg',quality:89,path:folder+key+'.jpg',animations:'disabled',
    mask:[p.getByText(/^(?:Dev Admin|dev@emdash\.local)$/)]})
  report.screens.push(key+'.jpg')
}
const record=(p,kind)=>{
  p.setDefaultTimeout(22000)
  p.setDefaultNavigationTimeout(55000)
  p.on('pageerror',err=>report.errors.push([kind,'pageerror',err.message.split('?')[0].slice(0,160)]))
  p.on('console',msg=>{if(msg.type()==='error')report.errors.push([kind,msg.text().split('?')[0].slice(0,160),msg.location().url.split('?')[0].slice(0,160)])})
  p.on('response',r=>{
    const name=new URL(r.url()).pathname
    if (r.status()>=400)report.errors.push([kind,r.status(),name])
    if(!['GET','HEAD'].includes(r.request().method())&&/^\/_emdash\/api\/(?:content|media|menus)/.test(name)&&!name.endsWith('/lock'))
      report.changes.push([kind,r.request().method(),name,r.status()])
  })
  p.on('requestfailed',r=>{
    const name=new URL(r.url()).pathname, issue=r.failure()?.errorText
    if(issue==='net::ERR_ABORTED')report.aborted.push([kind,name])
    else report.errors.push([kind,issue,name])
  })
}
let admin,guest,editor,a,g,e,zh,en,oldDraft,editorId
const read=async(path,status=200)=>{
  const url=new URL(path,origin)
  assert.equal(url.origin,origin)
  const response=await fetch(url,{redirect:'manual'})
  assert.equal(response.status,status,'GET '+path)
  return response.text()
}
const json=async(path)=>JSON.parse(await read(path))
const getEntry=(type,slug)=>api('/content/'+type+'/'+slug)
const click=(root,label)=>root.getByRole('button',{name:label,exact:true}).first().click()
const task=async(label,fn)=>{
  if(only.length&&!only.includes(label))return
  const step={label,start:now()}
  report.steps.push(step)
  try{await fn();step.ok=true}
  catch(error){
    step.ok=false
    const item={label,message:error.message.split('\n').slice(0,3).join('\n').slice(0,320),source:error.stack.match(/independent4b\.mjs:\d+/g)}
    report.failed.push(item)
    console.error(item)
    for(const [name,p] of [['admin',a],['guest',g]])await capture(p,'debug-'+label+'-'+name).catch(()=>{})
    process.exitCode=1
  } finally {step.end=now();save()}
}
const contentEdit=async path=>{
  await a.goto('/_emdash/admin'+path+'?locale=zh-TW')
  await a.locator('[data-cl-translation][data-compared=true]').waitFor({state:'attached',timeout:40000})
  await a.waitForTimeout(350)
}
const request=async(method,path,run)=>{
  const [r]=await Promise.all([a.waitForResponse(r=>r.request().method()===method&&new URL(r.url()).pathname==='/_emdash/api'+path),run()])
  assert.ok(r.ok(),method+' '+path+' status '+r.status())
  return r
}
const storeDraft=async path=>{
  await request('PUT',path,()=>a.keyboard.press('Control+s'))
  await a.waitForTimeout(450)
  return (await api(path)).item
}
const publish=async path=>{
  const {_rev}=await api(path)
  await api(path+'/publish','POST',{_rev})
}
const initialCheck=async()=>{
  zh=await json('/index.json');en=await json('/en/index.json')
  const page=await read('/products/')
  const catalog=JSON.parse(page.match(/window.ChiaWP=(.*?); const edition=/s)[1]).catalog
  const map=decodeURIComponent(await read('/sitemap.xml'))
  const baseline=paths.products.every(p=>[zh,en].every((list,i)=>list.some(r=>r.slug===p.slug&&r.code===p.code&&decodeURIComponent(r.url)===decodeURIComponent(i?p.en:p.zh))))
  check('original 175 bilingual paths and codes in both indexes',baseline&&paths.products.length===175&&zh.length===176&&en.length===175,{zh:zh.length,en:en.length})
  check('all 43 inherited group paths plus 1 user group',catalog.tree.length===44&&paths.categories.length===43&&paths.categories.every(c=>catalog.tree.some(t=>t.slug===c.slug)&&[c.zh,c.en].every(h=>map.includes(origin+decodeURIComponent(h)+'</loc>'))))
  oldDraft=await getEntry('news','article-2729')
  const added=zh.find(p=>p.code==='123456')
  check('existing draft and Chinese-only product isolated',!!oldDraft.item.draftRevisionId&&!!added&&!en.some(p=>p.code===added.code)&&!map.includes(origin+'/en'+decodeURIComponent(added.url)+'</loc>'))
  for (const [target,status] of [['/visual-lab/',404],['/api/catalog-order?collection=products',403]])await read(target,status)
  check('normal site denies workspace and anonymous sort access',true)
}
async function permissions(){
  editor=await localBrowser(origin)
  e=editor.page;record(e,'editor')
  await e.goto('/robots.txt')
  const auth=await editor.context.newCDPSession(e)
  await auth.send('WebAuthn.enable')
  await auth.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}})
  const email='isolated-qa-'+randomUUID()+'@example.invalid',name='本機驗收'
  const invite=await api('/auth/invite','POST',{email,role:40})
  const message=(await api('/dev/emails')).items.find(m=>m.message.to===email)?.message
  const link=new URL(invite.inviteUrl||message.text.match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+\/[^\s<>"]*token=[a-zA-Z0-9._-]+/)[0])
  assert.ok(['localhost','127.0.0.1'].includes(link.hostname))
  const token=link.searchParams.get('token')
  const sign=data=>e.evaluate(async({body,endpoint})=>{
    const r=await fetch('/_emdash/api/auth/invite/'+endpoint,{method:'POST',headers:{'X-EmDash-Request':'1','Content-Type':'application/json'},body:JSON.stringify(body)})
    if(!r.ok)throw Error('Editor setup '+r.status)
    return (await r.json()).data
  },data)
  const {options}=await sign({endpoint:'register-options',body:{token,name}})
  const credential=await e.evaluate(async o=>(await navigator.credentials.create({publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(o)})).toJSON(),options)
  const {user}=await sign({endpoint:'complete',body:{token,name,credential}})
  editorId=user.id
  assert.equal(user.role,40)
  const edRequest=async(path,method,data,status)=>{
    const r=await e.request.fetch(origin+path,{method,data,headers:{origin,'X-EmDash-Request':'1'},maxRedirects:0})
    assert.equal(r.status(),status,method+' '+path+' got '+r.status())
    return r
  }
  await edRequest('/api/catalog-order?collection=products','GET',undefined,403)
  await edRequest('/_emdash/api/menus','POST',{name:'forbidden-qa',label:'QA',locale:'zh-TW'},403)
  await edRequest('/_emdash/api/content/news_categories','POST',{slug:'must-not-post',data:{title_zh:'權限檢查'}},403)
  check('Editor cannot sort, create menus or create news categories',true,{role:user.role,statuses:[403,403,403]})
  const base='/_emdash/api/content/news'
  const draft=await edRequest(base,'POST',{slug:'review-draft',locale:'zh-TW',data:{title_zh:'限本機草稿',article_date:'2026-12-29T11:00:00Z',english_enabled:false}},201)
  const id=(await draft.json()).data.item.id
  const posted=await api('/content/news/'+id)
  await edRequest(base+'/'+id+'/publish','POST',{_rev:posted._rev},422)
  check('Editor can save a news draft but cannot publish',posted.item.status==='draft'&&!(await read('/news/')).includes('限本機草稿'),{save:201,publish:422})
  await edRequest('/_emdash/api/auth/logout','POST',{},200)
}

async function bilingual(){
  const extra=await getEntry('products',encodeURIComponent(zh.find(p=>p.code==='123456').slug))
  await contentEdit('/content/products/'+extra.item.id)
  const translation=a.locator('[data-cl-locale=products]')
  await translation.locator('[data-cl-field=ingredient_en]:visible').first().click()
  check('missing translation links to exact field',await a.locator('#field-ingredient_en').isVisible()&&await translation.getAttribute('data-state')==='翻譯未完成')
  await capture(a,'missing')
  const item=zh.find(p=>p.code==='70'),other=en.find(p=>p.code===item.code)
  const live=(await getEntry('products',item.slug)).item
  const path='/content/products/'+live.id
  await contentEdit(path)
  await a.locator('[data-cl-section=content]').click()
  await a.locator('.cl-language select').selectOption('en')
  await a.locator('#field-title_en').fill('')
  await a.locator('[data-cl-locale=products][data-state="翻譯未完成"]').waitFor()
  const saved=await storeDraft(path)
  check('draft retains current English detail and search',!!saved.draftRevisionId&&saved.liveRevisionId===live.liveRevisionId&&!!(await read(other.url))&&(await json('/api/catalogue.json?lang=en&code=70')).length===1)
  await click(a,'發佈變更')
  const warning=a.locator('[data-cl-publish-warning]')
  const note=await warning.innerText()
  check('explicit English withdrawal warning',/缺少英文/.test(note)&&/將不再顯示/.test(note),{note})
  await capture(a,'withdraw')
  await request('POST',path+'/publish',()=>a.locator('[data-confirm-action]').click())
  await read(other.url,404)
  await g.goto(item.url)
  const missing=(await g.locator('#mast a.lang,link[hreflang=en]').count())===0
  check('published Chinese remains, withdrawn English absent from language switch, sitemap and search',missing&&!(await read('/sitemap.xml')).includes(origin+other.url+'</loc>')&&!(await json('/api/catalogue.json?lang=en&code=70')).length)
  await capture(g,'published')
  await a.goto('/robots.txt')
  await api(path,'PUT',{data:{english_enabled:true,title_en:live.data.title_en},_rev:(await api(path))._rev})
  await publish(path)
  check('English restored',!!(await read(other.url)))
}
async function order(){
  const protectedProduct=await getEntry('products',zh[4].slug)
  const path='/content/products/'+protectedProduct.item.id
  const draft=await api(path,'PUT',{_rev:protectedProduct._rev,data:{rank:50000}})
  const published=protectedProduct.item.liveRevisionId
  const entry=slug=>a.locator('[data-slug="'+slug+'"]')
  await a.goto('/catalog-order/?collection=products')
  await a.locator('.row').first().waitFor()
  check('protected row in full order list',await a.locator('.row').count()===176&&await entry(zh[4].slug).locator('.grip').isDisabled())
  const drag=async(i,j)=>{
    const handle=a.locator('.grip').nth(i)
    const from=await handle.boundingBox(),to=await a.locator('.grip').nth(j).boundingBox()
    await a.mouse.move(from.x+8,from.y+8)
    await a.mouse.down()
    await a.mouse.move(to.x+8,to.y+8,{steps:12})
    await a.mouse.up()
    await a.locator('.changed').first().waitFor()
  }
  await drag(1,0)
  check('product mouse drag',await entry(zh[1].slug).getAttribute('data-position')==='1')
  await click(a,'取消變更')
  const target=zh.slice(140).find(p=>p.categories.length>1)
  await a.locator('.filters input').fill(target.code)
  await entry(target.slug).locator('.value input').fill('0')
  await entry(target.slug).locator('.value input').press('Enter')
  await a.locator('.filters input').fill('')
  await a.locator('footer .primary').click()
  await a.locator('dialog .primary').click()
  await a.locator('output').filter({hasText:'已發布 1 筆排序'}).waitFor()
  const after=await api(path)
  check('0 before positive and blank, multi-category product appears first in both languages, draft held',
    (await json('/index.json'))[0].code===target.code&&(await json('/en/index.json'))[0].code===target.code&&
    after.item.liveRevisionId===published&&after.item.draftRevisionId===draft.item.draftRevisionId&&after._rev===draft._rev,{code:target.code,from:zh.indexOf(target)+1})
  await capture(a,'sort')
  await a.goto('/catalog-order/?collection=product_categories')
  await a.locator('.row').first().waitFor()
  const first=await a.locator('.row').first().getAttribute('data-slug')
  await drag(0,1)
  await a.locator('footer .primary').click()
  await a.locator('dialog .primary').click()
  await a.locator('output').filter({hasText:/已發布 \d+ 筆排序/}).waitFor()
  await g.goto('/products/')
  const groups=await g.evaluate(()=>ChiaWP.catalog.tree.filter(t=>!t.parent).map(t=>t.slug))
  check('category drag persisted to frontend',groups[1]===first,{top:groups.slice(0,3)})
  await a.locator('.filters select').selectOption({index:1})
  await a.locator('.row').first().waitFor()
  const parent=a.locator('.filters select option:checked')
  const children=await a.locator('.row').count()
  check('child order separate from root list',children>0&&(await parent.innerText()).includes('子分類'),{children})
  await capture(a,'children')
}
async function menus(){
  const endpoint='/menus/header-en'
  await a.goto('/_emdash/admin'+endpoint)
  const row=a.locator('[data-menu-item-id]')
  await row.first().waitFor({timeout:45000})
  await click(a,'Add items')
  const dialog=a.getByRole('dialog')
  await dialog.getByRole('combobox').first().click()
  await a.getByRole('option',{name:'Custom link'}).click()
  await dialog.getByRole('textbox').first().fill('QA guide')
  await dialog.locator('input[name=url]').fill('/privacy-policy/')
  const create=await request('POST',endpoint+'/items',()=>dialog.getByRole('button',{name:/^(Add|新增).*1/}).click())
  const id=(await create.json()).data.id
  const added=a.locator('[data-menu-item-id="'+id+'"]')
  await added.waitFor()
  const f=await added.locator('[data-drag-handle]').boundingBox(),t=await row.first().boundingBox()
  await a.mouse.move(f.x+f.width/2,f.y+f.height/2)
  await a.mouse.down()
  await a.mouse.move(f.x+f.width/2,t.y+t.height/2,{steps:20})
  await a.locator('[data-drop-line]').waitFor()
  await request('POST',endpoint+'/reorder',()=>a.mouse.up())
  await g.goto('/en/contact-us/')
  const first=g.locator('.rail nav a').first()
  check('English native menu drag and canonical internal link',await first.textContent()==='QA guide'&&await first.getAttribute('href')==='/en/privacy/')
  await g.locator('#browse').hover()
  await g.locator('#mega').waitFor()
  await capture(g,'mega')
  await g.setViewportSize({width:820,height:1040})
  await g.locator('#hamburger').click()
  await g.locator('#mobile a[href="/en/privacy/"]').click()
  await g.waitForURL('**/en/privacy/')
  check('tablet uses same English entry',!!(await g.locator('.nr-story-head h1').innerText()))
  await g.setViewportSize({width:1440,height:920})
  await added.locator('[aria-haspopup=menu]').click()
  await a.getByRole('menuitem',{name:/刪除|Delete/}).click()
  await request('DELETE',endpoint+'/items/'+id,()=>click(a,/^(刪除|Delete)$/))
  check('native deletion removes header link',!(await read('/en/')).includes('QA guide'))
}

async function topics(){
  const cat='/content/news_categories'
  await a.goto('/_emdash/admin'+cat+'/new?locale=zh-TW')
  await a.locator('#field-title_zh').fill('驗收活動')
  await a.locator('#field-title_en').fill('QA events')
  await a.locator('#field-rank').fill('0')
  await a.getByLabel('代稱',{exact:true}).fill('qa-events')
  const created=await request('POST',cat,()=>click(a,'儲存草稿'))
  const topic=cat+'/'+(await created.json()).data.item.id
  await a.waitForURL(u=>u.pathname.endsWith(topic))
  check('category draft absent from frontend',!(await read('/news/')).includes('驗收活動'))
  await click(a,/^(立即發佈|Publish now)$/)
  await request('POST',topic+'/publish',()=>a.locator('[data-confirm-action]').click())
  await g.goto('/news/')
  await g.locator('.nr-filters a').filter({hasText:'驗收活動'}).click()
  await g.waitForURL('**/news/category/qa-events/')
  check('published term links to correct English URL',await g.locator('link[hreflang=en]').getAttribute('href')===origin+'/en/latest-news/category/qa-events/')
  const news=(await getEntry('news','article-2512')).item
  const path='/content/news/'+news.id
  await contentEdit(path)
  const select=a.locator('[data-cl-topics] select')
  await select.selectOption('qa-events')
  const saved=await storeDraft(path)
  await capture(a,'story-category')
  check('article saved in one category, still absent from new public topic',saved.data.topic_key==='qa-events'&&saved.liveRevisionId===news.liveRevisionId&&!(await read('/news/category/qa-events/')).includes(news.data.title_zh))
  await assert.rejects(api(topic,'DELETE'),/409 .*TOPIC_IN_USE/)
  check('draft relation blocks category deletion',true,{status:409})
  await click(a,'發佈變更')
  await request('POST',path+'/publish',()=>a.locator('[data-confirm-action]').click())
  await a.goto('/_emdash/admin/media')
  await g.reload()
  await g.locator('.nr-story').waitFor()
  await g.locator('#mast a.lang').click()
  await g.waitForURL('**/en/latest-news/category/qa-events/')
  await g.setViewportSize({width:390,height:844})
  const all=await g.locator('.nr-filters a').first().evaluate(n=>getComputedStyle(n,'::before').content)
  check('English mobile filter, one matching story, no overflow',all.includes('All news')&&await g.locator('.nr-story').count()===1&&await g.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),{all})
  await capture(g,'topic-mobile')
  await assert.rejects(api(topic,'DELETE'),/409 .*TOPIC_IN_USE/)
  check('live relation blocks category deletion',true,{status:409})
  const file=readFileSync('public/mix/staff.jpg')
  const filename='private-approval.jpg'
  await click(a,/上傳檔案|upload files/i)
  await a.locator('input[type=file]').last().setInputFiles({name:filename,mimeType:'image/jpeg',buffer:file})
  let picture
  for(let n=0;n<35&&!picture;n++){
    await a.waitForTimeout(500)
    picture=(await api('/media?limit=20')).items.find(it=>it.filename===filename&&it.status==='ready')
  }
  assert.ok(picture)
  const {id,url,width,height}=picture
  const media={provider:'local',id,url,width,height,filename}
  assert.equal(new URL(url,origin).origin,origin)
  const hash=b=>createHash('sha256').update(b).digest('hex')
  check('original visible only with a verified staff session before publication',
    (await fetch(origin+url)).status===404 && hash(file)===hash(await (await a.request.get(origin+url)).body()),{bytes:file.length,width,height})
  const current=await api(path)
  await api(path,'PUT',{_rev:current._rev,data:{cover_image:media}})
  check('new image withheld until story publication',!(await read('/news/category/qa-events/')).includes(url))
  await publish(path)
  await g.reload()
  const img=g.locator('.nr-thumb').first()
  await img.scrollIntoViewIfNeeded()
  const metrics=await img.evaluate(async n=>{
    await n.decode()
    const u=new URL(n.currentSrc)
    return {type:u.searchParams.get('f'),width:u.searchParams.get('w'),attribute:n.getAttribute('loading'),
      sizes:n.sizes,candidates:n.srcset.split(',').length,bytes:performance.getEntriesByName(n.currentSrc)[0]?.encodedBodySize,
      downloadedOriginal:performance.getEntriesByName(location.origin+n.dataset.original).length}
  })
  check('published upload served as smaller responsive WebP once',metrics.type==='webp'&&metrics.attribute==='lazy'&&metrics.candidates>=2&&metrics.bytes>0&&metrics.bytes<file.length&&metrics.downloadedOriginal===0,metrics)
  await capture(g,'upload-mobile')
  await assert.rejects(api('/media/'+id,'DELETE'),/409 .*IMAGE_IN_USE/)
  check('published cover protected from removal',true,{status:409})
}
async function inquiry(){
  await g.setViewportSize({width:1440,height:900})
  await g.goto('/')
  const image=g.locator('#hero img[data-original]').first()
  const old=await image.evaluate(async n=>{
    await n.decode()
    const u=new URL(n.currentSrc)
    return {width:u.searchParams.get('w'),priority:n.fetchPriority,type:u.searchParams.get('f'),bytes:performance.getEntriesByName(n.currentSrc)[0]?.encodedBodySize,downloadedOriginal:performance.getEntriesByName(location.origin+n.dataset.original).length}
  })
  check('existing banner uses responsive image without raw download',old.bytes>0&&old.downloadedOriginal===0,old)
  await capture(g,'home')
  await g.goto('/products/')
  await g.locator('#query').fill('ＡＣ４２５７０１００')
  const card=g.locator('#results article:has(a[data-product="70"]) [data-pick]')
  await card.click()
  await g.locator('#carry').click()
  await g.locator('#panel [data-inquiry]').click()
  await g.waitForURL('**/contact/')
  const count=g.locator('#iq-rows [data-qty]').first()
  await count.fill('4')
  await count.blur()
  const chosenRequest=g.waitForRequest(r=>r.url()===origin+'/api/catalogue.json'&&r.method()==='POST')
  await g.locator('#mast a.lang').click()
  const load = await chosenRequest
  await g.waitForURL('**/en/contact-us/')
  await count.waitFor()
  const calls=await g.evaluate(()=>performance.getEntriesByType('resource').filter(r=>r.name.includes('/api/catalogue.json')).map(r=>new URL(r.name).search))
  check('search and selected-only inquiry, switch keeps code and quantity',await count.inputValue()==='4'&&(await g.locator('#iq-rows').innerText()).includes('No. 70')&&calls.length===1&&calls[0]===''&&JSON.stringify(load.postDataJSON())===JSON.stringify({lang:'en',codes:['70']}),{calls,readBody:load.postDataJSON()})
  const selected=(await json('/api/catalogue.json?lang=zh&code=70&code=123456'))
  const ordered=['70','123456'].map(code=>selected.find(s=>s.code===code))
  assert.ok(ordered.every(x=>x?.productId && x.selectionVersion))
  await g.goto('/contact/?items=70,123456&item_ids='+ordered.map(x=>x.productId).join(',')+
    '&item_versions='+ordered.map(x=>x.selectionVersion).join(','))
  await g.locator('#iq-rows li').nth(1).waitFor()
  await g.locator('#mast a.lang').click()
  await g.locator('#iq-unavailable:not([hidden])').waitFor()
  check('Chinese-only item identified without substitution in English',(await g.locator('#iq-unavailable').innerText()).includes('123456')&&await g.locator('#iq-rows li').count()===1)
  await capture(g,'inquiry')
  await g.locator('#mast a.lang').click()
  await g.locator('#iq-rows li').nth(1).waitFor()
  check('both selected codes restored after return to Chinese',await g.locator('#iq-rows li').count()===2)
  let release
  const pause=new Promise(resolve=>{release=resolve})
  await g.route(origin+'/api/catalogue.json',async route=>{await pause;await route.continue()})
  const waiting=g.waitForRequest(r=>new URL(r.url()).pathname==='/api/catalogue.json')
  await g.reload({waitUntil:'domcontentloaded'})
  await waiting
  const submit=g.locator('#request [type=submit]')
  const blocked=await submit.isDisabled()
  release()
  await submit.click()
  const focus=await g.evaluate(()=>document.activeElement?.getAttribute('name'))
  check('submit blocked during reload and first invalid contact focused',blocked&&focus==='name',{blocked,focus})
}

try {
  report.menus=await seedMenus(api)
  await api('/auth/me','POST',{action:'dismissWelcome'})
  admin=await localBrowser(origin)
  guest=await localBrowser(origin)
  report.chrome=admin.browser.version()
  a=admin.page;g=guest.page
  record(a,'admin');record(g,'guest')
  await g.emulateMedia({reducedMotion:'reduce'})
  await g.setViewportSize({width:1440,height:920})
  await a.goto('/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin/content/products')
  await a.locator('tbody tr').first().waitFor({timeout:65000})
  await initialCheck()
  await task('rights',permissions)
  await task('language',bilingual)
  await task('order',order)
  await task('menus',menus)
  await task('topics',topics)
  await task('inquiry',inquiry)
  const endDraft=await getEntry('news','article-2729')
  check('original article-2729 pending revision preserved',
    endDraft._rev===oldDraft._rev&&oldDraft.item.draftRevisionId===endDraft.item.draftRevisionId&&JSON.stringify(endDraft.item.data)===JSON.stringify(oldDraft.item.data))
  report.ready=report.steps.every(x=>x.ok)&&!report.errors.length
  if(!report.ready)process.exitCode=1
} finally {
  if(editorId)await api('/admin/users/'+editorId+'/disable','POST',{}).catch(()=>{})
  for(const ctx of [editor,guest,admin])await ctx?.browser.close()
  await api('/auth/logout','POST',{}).catch(()=>{})
  report.flags=server.flags()
  await server.close()
  report.end=now()
  save()
  console.log('Ready:',report.ready,'Failures:',report.failed,'Diagnostics:',report.errors)
}
