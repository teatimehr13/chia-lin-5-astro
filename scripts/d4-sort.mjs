import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {startFour} from './four-lab.mjs'
import {localBrowser} from './browser.mjs'
import {compareRank, orderSnapshot} from '../src/sorting/rank.ts'

const dir='evidence/4d/sort-'+Date.now()+'/'
console.log(dir)
mkdirSync(dir,{recursive:true})
const report={started:new Date(),steps:[],console:[],http:[],ok:false}
const {api,server,origin,project}=await startFour('order',4650)
report.lab=project.id
const {page,browser,context}=await localBrowser(origin)
const products='/content/products'
const order='/api/catalog-order?collection='
const row=slug=>page.locator('[data-slug="'+slug+'"]')
const edit=async(p=page)=>p.getByRole('button',{name:'調整順序'}).click()
const cancel=async()=>page.getByRole('button',{name:'取消',exact:true}).click()
const jump=async(item,pos,p=page)=>{
  const target=p.locator('[data-slug="'+item.slug+'"]')
  if(!await target.count()) await p.locator('[type=search]').fill(item.code)
  await target.locator('.rank-number').click()
  if(pos==='first'||pos==='last') await target.getByText(pos==='first'?'移至最前':'移至最後').click()
  else {
    await target.locator('form input').fill(String(pos))
    await target.getByText('確定',{exact:true}).click()
  }
  await p.locator('[type=search]').fill('')
}
const shot=async name=>{
  await page.evaluate(()=>document.fonts.ready)
  await page.screenshot({path:dir+name+'.png',animations:'disabled'})
}
const step=(what,details={})=>{
  console.log(what,details)
  report.steps.push({what,...details})
}
function listen(p){
  p.on('dialog',dialog=>dialog.accept())
  p.on('pageerror',err=>report.console.push(err.message.slice(0,180)))
  p.on('console',msg=>{if(['error','warning'].includes(msg.type()))report.console.push(msg.text().slice(0,180))})
  p.on('response',r=>{if(r.status()>=400 || ['PUT','POST'].includes(r.request().method()))
    report.http.push({method:r.request().method(),path:new URL(r.url()).pathname,status:r.status()})})
  p.setDefaultTimeout(30000)
}
listen(page)
async function open(name='products',p=page){
  const res=await p.goto('/catalog-order/?collection='+name)
  assert.equal(res.status(),200)
  await p.locator('[data-slug]').first().waitFor()
  if(name==='products') await edit(p)
}
async function list(name='products'){
  const res=await context.request.get(order+name)
  assert.equal(res.status(),200)
  return (await res.json()).rows
}
async function drag(a,b){
  const x=await row(a).locator('.grip').boundingBox(),y=await row(b).boundingBox()
  await page.mouse.move(x.x+x.width/2,x.y+x.height/2)
  await page.mouse.down()
  await page.mouse.move(y.x+90,y.y+y.height/2,{steps:10})
  await page.mouse.up()
  assert.ok(await page.locator('.changed').count())
}
async function confirm(p=page,screen=''){
  await p.locator('footer .primary, .toolrow .accent').click()
  await p.locator('dialog[open]').waitFor()
  if(screen) await shot(screen)
  await p.locator('dialog .primary').click()
}
async function success(count){
  await page.locator('output').filter({hasText:'已發布 '+count+' 筆排序'}).waitFor()
}
try{
  for(const path of ['/catalog-order/',order+'products']){
    const response=await fetch(origin+path)
    assert.equal(response.status,403)
    assert.match(response.headers.get('cache-control'),/no-store/)
  }
  const auth=await context.request.post('/_emdash/api/auth/dev-bypass',{headers:{origin,'X-EmDash-Request':'1'},data:{}})
  assert.equal(auth.status(),200)
  await page.setViewportSize({width:1340,height:850})
  const oldDraft=await api('/content/news/article-2729')
  assert.ok(oldDraft.item.draftRevisionId)
  const initial=await list(),categories=await list('product_categories')
  assert.equal(initial.length,176)
  assert.equal(categories.length,44)
  assert.equal(initial.at(-1).rank,null)
  assert.equal(categories.at(-1).rank,null)
  step('anonymous refused, published counts and blank tails',{products:initial.length,categories:categories.length})
  const headers={origin,'X-EmDash-Request':'1'}
  const versions=orderSnapshot({rows:initial,categories})
  const post=(ids,headers)=>context.request.post(order+'products',{headers,data:{versions,ids}})
  const id=initial[0].id
  assert.equal((await post([id,initial[1].id],headers)).status(),400)
  assert.equal((await post([id],{origin})).status(),403)
  assert.equal((await post([id],headers)).status(),200)
  step('preflight denies multiple IDs and absent request header')
  await open()
  await shot('products')
  const [one,two,three,four,five]=initial
  const original=await api(products+'/'+one.id)
  const filter=page.locator('.filters select')
  const byNhi=initial.find((r,i)=>i>50&&r.nhi&&r.groups.length>1)
  await page.locator('[type=search]').fill(byNhi.nhi)
  assert.equal(await row(byNhi.slug).count(),1)
  await page.locator('[type=search]').fill('')
  for(const category of byNhi.groups){
    await filter.selectOption(category)
    assert.equal(await row(byNhi.slug).count(),1)
  }
  await shot('filter')
  await filter.selectOption('')
  step('multi-category display and search',{groups:byNhi.groups.length})
  await drag(one.slug,three.slug)
  assert.equal(await row(one.slug).getAttribute('data-position'),'3')
  await jump(one,'last')
  assert.equal(await row(one.slug).getAttribute('data-position'),'176')
  await jump(one,'first')
  assert.equal(await row(one.slug).getAttribute('data-position'),'1')
  await jump(one,140)
  assert.equal(await row(one.slug).getAttribute('data-position'),'140')
  await shot('position')
  await cancel()
  await page.getByLabel('第一頁').click()
  await edit()
  const handle=row(one.slug).locator('.grip')
  await handle.focus()
  await handle.press('Space')
  await page.waitForTimeout(100)
  await page.keyboard.press('ArrowDown')
  await page.waitForTimeout(250)
  await page.keyboard.press('Space')
  await page.waitForTimeout(280)
  assert.equal(await row(one.slug).getAttribute('data-position'),'2')
  await cancel()
  assert.equal(await row(one.slug).getAttribute('data-position'),'1')
  assert.equal((await api(products+'/'+one.id))._rev,original._rev)
  step('drag, keyboard, first, last, position 140, cancel')
  await edit()
  await row(one.slug).locator('.rank-number').click()
  await row(one.slug).locator('form input').fill('4.5')
  assert.equal(await row(one.slug).locator('form input').evaluate(el=>el.checkValidity()),false)
  await page.keyboard.press('Escape')
  const beforeNhi=await api(products+'/'+byNhi.id)
  await jump(one,'last')
  await jump(byNhi,'first')
  // A blank last rank can require assigning its predecessor a value as well.
  const pendingProducts=await page.locator('dialog[aria-label="確認排序"] li').count()
  assert.ok(pendingProducts>=2)
  await confirm(page,'review')
  await success(1)
  assert.equal((await api(products+'/'+byNhi.id)).item.version,byNhi.version)
  for(let i=1;i<pendingProducts;i++){
    await confirm()
    await success(1)
  }
  const updated=await list()
  assert.equal(updated[0].id,byNhi.id)
  const firstRank=updated[0].rank
  assert.equal(updated.at(-1).id,one.id)
  assert.deepEqual(updated.find(r=>r.id===byNhi.id).groups,byNhi.groups)
  assert.deepEqual(updated,[...updated].sort(compareRank))
  const afterNhi=await api(products+'/'+byNhi.id)
  assert.deepEqual(afterNhi.item.data,{...beforeNhi.item.data,rank:firstRank})
  for(const path of ['/index.json','/en/index.json']){
    const items=await (await fetch(origin+path)).json()
    assert.equal(items[0].code,byNhi.code)
    assert.equal(items.some(r=>r.code==='123456'),!path.startsWith('/en/'))
  }
  step('first and last, global change, references preserved',{code:byNhi.code,from:initial.indexOf(byNhi)+1,bothLanguagesFirst:true})
  await page.evaluate(()=>window.scrollTo(0,0))
  for(const [width,height,name] of [[390,844,'mobile'],[820,900,'tablet']]){
    await page.setViewportSize({width,height})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await shot(name)
  }
  await page.setViewportSize({width:1340,height:850})
  step('responsive widths')
  await open('product_categories')
  const top=categories.filter(r=>!r.groups.length),parent=top.find(r=>categories.filter(x=>x.groups[0]===r.groupId).length>2)
  const child=categories.filter(r=>r.groups[0]===parent.groupId)
  await drag(top[2].slug,top[0].slug)
  await filter.selectOption(parent.groupId)
  await drag(child[2].slug,child[0].slug)
  await shot('categories')
  let pending=await page.locator('.changed').count()
  await filter.selectOption('')
  pending+=await page.locator('.changed').count()
  await confirm()
  assert.equal(pending,2)
  await success(1)
  await confirm()
  await success(1)
  const after=await list('product_categories')
  assert.equal(after.filter(r=>!r.groups.length)[0].id,top[2].id)
  assert.equal(after.filter(r=>r.groups[0]===parent.groupId)[0].id,child[2].id)
  step('independent parent and child category drag + two explicit confirmations',{pending})
  const names=await list('news_categories')
  assert.equal(names.length,4)
  await open('news_categories')
  await drag(names[1].slug,names[0].slug)
  await shot('news')
  await confirm()
  await success(1)
  assert.equal((await list('news_categories'))[0].id,names[1].id)
  step('news category drag')
  await open()
  const equal=initial[17]
  const sameRank=await api(products+'/'+equal.id)
  const staged=await api(products+'/'+equal.id,'PUT',{_rev:sameRank._rev,data:{rank:firstRank}})
  await api(products+'/'+equal.id+'/publish','POST',{_rev:staged._rev})
  const expected=[byNhi.slug,equal.slug].sort()
  assert.deepEqual((await list()).slice(0,2).map(r=>r.slug),expected)
  for (const path of ['/index.json','/en/index.json'])
    assert.deepEqual((await (await fetch(origin+path)).json()).slice(0,2).map(r=>r.slug),expected)
  step('same rank sorted by slug in both languages',{expected})
  await open()
  await jump(two,'first')
  const parentPath='/content/product_categories/'+parent.id
  const originalParent=await api(parentPath)
  const categoryDraft=await api(parentPath,'PUT',{_rev:originalParent._rev,data:{rank:777}})
  await confirm()
  await page.locator('output').filter({hasText:'HTTP 409'}).waitFor()
  assert.equal((await api(products+'/'+two.id)).item.version,two.version)
  assert.equal((await api(parentPath))._rev,categoryDraft._rev)
  step('stale classification preflight 409, category draft held, product untouched')
  await open()
  const stale=await context.newPage()
  listen(stale)
  await open('products',stale)
  await jump(two,'last',stale)
  await jump(two,'first')
  await confirm()
  await success(1)
  await confirm(stale)
  await stale.locator('output').filter({hasText:'HTTP 409'}).waitFor()
  assert.equal((await list())[0].id,two.id)
  await stale.screenshot({path:dir+'conflict.png'})
  await stale.close()
  step('stale tab preflight 409')
  for(const [target,when] of [[three,'put'],[four,'publish']]){
    await open()
    const path=products+'/'+target.id,live=await api(path)
    await jump(target,'first')
    let injected=false
    await page.route('**/_emdash/api'+path+(when==='publish'?'/publish':''),async route=>{
      if(!['POST','PUT'].includes(route.request().method())) return route.continue()
      const {_rev}=await api(path)
      await api(path,'PUT',{_rev,data:{rank:10101}})
      injected=true
      await route.continue()
    })
    await confirm()
    await page.locator('output').filter({hasText:'HTTP 409'}).waitFor()
    assert.ok(injected)
    const after=await api(path)
    assert.ok(after.item.draftRevisionId)
    assert.equal(after.item.liveRevisionId,live.item.liveRevisionId)
    assert.equal(after.item.data.rank,10101)
    const locked=(await list()).find(r=>r.id===target.id)
    assert.equal(locked.title,live.item.data.title_zh)
    assert.equal(locked.rank,live.item.data.rank)
    await open()
    assert.ok(await row(target.slug).locator('.rank-number').isDisabled())
    step('native 409, other draft preserved before '+when)
  }
  await jump(five,'first')
  await confirm()
  await success(1)
  await page.evaluate(()=>window.scrollTo(0,0))
  await shot('draft-protection')
  assert.equal((await api(products+'/'+four.id)).item.data.rank,10101)
  step('unrelated edits allowed with drafts in the catalogue')
  // Local dev-mail sink and virtual passkey, never an external invitation.
  const editor=await localBrowser(origin)
  try {
    await editor.page.goto('/robots.txt')
    const cdp=await editor.context.newCDPSession(editor.page)
    await cdp.send('WebAuthn.enable')
    await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',
      hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}})
    const email='sorting-'+project.id+'@example.invalid'
    await api('/dev/emails')
    const invite=await api('/auth/invite','POST',{role:40,email})
    const msg=(await api('/dev/emails')).items.find(x=>x.message.to===email)?.message
    // A restored database may still use the original preview's loopback
    // port for invitation links. Do not visit that link or use its origin.
    const href=invite.inviteUrl || msg?.text.match(/http:\/\/(?:localhost|127\.0\.0\.1):\d+\/[^\s]+token=[^\s]+/)?.[0]
    assert.ok(href,'missing loopback invitation in local capture')
    const url=new URL(href)
    assert.ok(['localhost','127.0.0.1'].includes(url.hostname))
    const token=url.searchParams.get('token'),name='Sorting Lab'
    const post=async(path,data)=>{
      const r=await editor.context.request.post('/_emdash/api/'+path,{headers:{origin,'X-EmDash-Request':'1'},data})
      assert.ok(r.ok(),path+' returned '+r.status())
      return (await r.json()).data
    }
    const reg=await post('auth/invite/register-options',{token,name})
    const credential=await editor.page.evaluate(async options=>(await navigator.credentials.create({
      publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(options)
    })).toJSON(),reg.options)
    const user=await post('auth/invite/complete',{token,name,credential})
    assert.equal(user.user.role,40)
    const me=await editor.context.request.get('/_emdash/api/auth/me')
    assert.equal((await me.json()).data.role,40)
    const paths=['/catalog-order/',order+'products',order+'product_categories',order+'news_categories']
    for(const path of paths) assert.equal((await editor.context.request.get(path)).status(),403)
    assert.equal((await editor.context.request.post(order+'products',
      {headers:{origin,'X-EmDash-Request':'1'},data:{}})).status(),403)
    await post('auth/logout',{})
    step('Editor session refused 403 on page, three collections and preflight')
  } finally {await editor.browser.close()}
  assert.equal((await api('/content/news/article-2729'))._rev,oldDraft._rev)
  assert.equal(report.http.filter(r=>r.status===409).length,4)
  assert.deepEqual(report.console.filter(s=>!s.includes('409 (Conflict)')),[])
  for (const [i,phase] of [[6,'put'],[10,'publish']]) {
    const [done,mid,future]=initial.slice(i,i+3)
    await open()
    const key=products+'/'+mid.id
    const prev=await api(key)
    const untouched=await api(products+'/'+future.id)
    for(const item of [done,mid,future])await jump(item,'first')
    const previousFirst=(await list())[0].rank
    const rank=previousFirst-2
    await confirm()
    await success(1)
    assert.equal((await api(products+'/'+done.id)).item.data.rank,previousFirst-1)
    assert.equal((await api(key))._rev,prev._rev)
    let lost=0
    await page.route('**/_emdash/api'+key+(phase==='publish'?'/publish':''),async route=>{
      if(route.request().method()==='GET')return route.continue()
      const result=await route.fetch()
      assert.equal(result.status(),200)
      lost++
      await route.abort('failed')
    })
    await confirm()
    const summary=page.locator('dialog[open]')
    await summary.waitFor()
    const message=await summary.innerText()
    assert.ok(message.includes('已發布並核對')&&message.includes('尚未送出'))
    assert.ok(message.includes(phase==='put'?'待審草稿':'目前公開值 '+rank+'，無待審草稿'))
    await shot('lost-'+phase)
    assert.equal((await api(products+'/'+future.id))._rev,untouched._rev)
    const actual=await api(key)
    assert.deepEqual(actual.item.data,{...prev.item.data,rank})
    assert.equal(!!actual.item.draftRevisionId,phase==='put')
    assert.equal(actual.item.liveRevisionId===prev.item.liveRevisionId,phase==='put')
    assert.equal(lost,1)
    step('response lost after '+phase,{lost,done:done.slug,target:mid.slug,untouched:future.slug,draft:!!actual.item.draftRevisionId,message})
  }
  assert.deepEqual(report.console.filter(s=>!s.includes('409 (Conflict)')&&!s.includes('net::ERR_FAILED')),[])
  assert.equal((await api('/content/news/article-2729'))._rev,oldDraft._rev)
  assert.equal((await api(parentPath))._rev,categoryDraft._rev)
  step('original article-2729 and pending category revision preserved')
  report.ok=true
} catch(error) {
  console.log((await page.locator('body').innerText()).slice(-720))
  await shot('last-error').catch(()=>{})
  throw error
} finally {
  report.finished=new Date()
  report.flags=server.flags()
  writeFileSync(dir+'results.json',JSON.stringify(report,null,2))
  await browser.close()
  await server.close()
}
