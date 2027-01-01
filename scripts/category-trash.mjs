// B49. Only create, restore and permanently delete our own disposable rows.
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {startFour} from './four-lab.mjs'
import {adminPage,localBrowser} from './browser.mjs'
import {editorSession} from './d1-rights-auth.mjs'

const {api,server,project,origin}=await startFour('ui',4663)
const dir='.local/A13-categories/'+project.id+'/'
mkdirSync(dir,{recursive:true})
console.log(dir)
const {browser,page}=await localBrowser(origin)
const cases=['product_categories','news_categories']
const widths=[390,1440]
const problems=[]
const writes=[]
const records=new Map()
const title=(c,width,action)=>'B49 '+(c==='news_categories'?'消息':'藥品')+' '+width+' '+action
const row=(p,name)=>p.locator('main tbody tr').filter({hasText:name})
const auth='**/_emdash/api/auth/me'
const trash=p=>p.getByRole('tab',{name:/回收桶/})
const photo=(p,file)=>p.screenshot({path:dir+file+'.png',animations:'disabled'})
function monitor(p){
  p.setDefaultTimeout(30000)
  p.on('pageerror',error=>problems.push(error.message))
  p.on('request',r=>{
    if(r.method()!=='GET' && /\/(restore|permanent)$/.test(new URL(r.url()).pathname))writes.push(r.method())
  })
}
async function open(p,c,width){
  await p.setViewportSize({width,height:width===390?844:900})
  await p.goto('/_emdash/admin/content/'+c)
  await p.locator('[data-cl-tree] tbody a').first().waitFor()
}
async function readonly(p,c,width,label){
  const item=row(p,title(c,width,'restore'))
  await item.waitFor()
  assert.equal(await p.locator('main tbody tr :is(button,[role=button])').count(),0)
  assert.equal(await p.locator('[data-confirm-action]').count(),0)
  assert.equal(await p.locator('main a[href*="/'+c+'/new"]:visible').count(),0)
  await photo(p,c+'-'+width+'-'+label)
}
let viewer
try{
  monitor(page)
  await api('/auth/me','POST',{action:'dismissWelcome'})
  for(const c of cases)for(const width of widths)for(const action of ['restore','permanent']){
    const name=title(c,width,action)
    const base='/content/'+c
    const {item}=await api(base,'POST',{locale:'zh-TW',data:{title_zh:name}})
    assert.equal(item.data.title_zh,name)
    const key=base+'/'+item.id
    records.set(name,key)
    await api(key,'DELETE')
  }
  await adminPage(page)
  viewer=await editorSession(origin,api)
  const v=viewer.page
  monitor(v)
  await viewer.request('/auth/me','POST',{action:'dismissWelcome'})
  for(const c of cases){
    for(const width of widths){
      await open(v,c,width)
      await trash(v).click()
      await readonly(v,c,width,'viewer')
    }
    // A cached administrator identity must not authorize a pending or failed check.
    await open(page,c,390)
    let release,seen
    const gate=new Promise(resolve=>release=resolve)
    const started=new Promise(resolve=>seen=resolve)
    await page.route(auth,async route=>{
      seen()
      await gate
      await route.fulfill({status:503,json:{success:false}})
    })
    try {
      await trash(page).click()
      await Promise.race([started,page.waitForTimeout(5000).then(()=>assert.fail('Missing role check'))])
      await readonly(page,c,390,'pending')
      const response=page.waitForResponse(r=>r.url().endsWith('/auth/me')&&r.status()===503)
      release()
      await response
      await readonly(page,c,390,'failed')
    }finally{
      release()
      await page.unroute(auth)
    }
    console.log(c,'role 40, pending and failed checks locked')
  }
  assert.deepEqual(writes,[])
  for(const c of cases)for(const width of widths){
    await open(page,c,width)
    await trash(page).click()
    for(const action of ['permanent','restore']){
      const name=title(c,width,action)
      const item=row(page,name)
      await item.locator('button').click()
      const option=page.getByRole('menuitem').filter({hasText:action==='permanent'?/永久|permanent/i:/還原|復原|restore/i})
      const done=page.waitForResponse(r=>new URL(r.url()).pathname==='/_emdash/api'+records.get(name)+'/'+action)
      await option.click()
      if(action==='permanent'){
        const confirm=page.locator('[data-confirm-action]')
        await confirm.waitFor()
        await photo(page,c+'-'+width+'-admin-confirm')
        await confirm.click()
      }
      assert.ok((await done).ok())
      await item.waitFor({state:'detached'})
      if(action==='restore')assert.equal((await api(records.get(name))).item.data.title_zh,name)
    }
    console.log(c,width,'admin restore and permanent delete OK')
  }
  assert.deepEqual(writes,['DELETE','POST','DELETE','POST','DELETE','POST','DELETE','POST'])
  assert.deepEqual(problems,[])
}catch(error){
  console.log((await page.locator('body').innerText().catch(()=>'' )).slice(-420),problems,writes)
  await photo(page,'failure')
  throw error
}finally{
  await viewer?.close()
  await browser.close()
  await server.close()
}
