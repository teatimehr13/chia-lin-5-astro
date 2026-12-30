import {startFour} from './four-lab.mjs'
import {localBrowser} from './browser.mjs'
import {mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'

const out='evidence/4b/visual/'
mkdirSync(out,{recursive:true})
const results={start:new Date(),views:[],fallback:[],errors:[],complete:false}
const {origin,server,project,api}=await startFour('visual',4616)
results.project=project.id
let chrome
try {
  chrome=await localBrowser(origin)
  const {page,context}=chrome
  page.setDefaultTimeout(60000)
  page.on('pageerror',e=>results.errors.push(e.name+' '+e.message.split('?')[0].slice(0,160)))
  page.on('console',e=>{if(e.type()==='error')results.errors.push(e.text().split('?')[0].slice(0,140))})
  await page.emulateMedia({reducedMotion:'reduce'})
  const original=await api('/content/homepages/home')
  await page.goto('/_emdash/api/auth/dev-bypass?redirect=/?visual=edit')
  await page.locator('.emdash-tb-toggle-track').click()
  await page.locator('#emdash-toolbar[data-edit-mode=true]').waitFor()
  const views=['/','/privacy-policy/','/news/','/news-sample-5/']
  for(const path of views){
    if(path!=='/')await page.goto(path+'?visual=edit')
    if(path.includes('privacy')||path.includes('sample'))await page.locator('.emdash-inline-editor').waitFor({timeout:60000}).catch(()=>results.errors.push('Missing editor '+path))
    for(const width of [1440,820,390]){
      await page.setViewportSize({width,height:900})
      await page.waitForTimeout(230)
      const view=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth-innerWidth,
        markers:document.querySelectorAll('[data-emdash-ref]').length,toolbar:!!document.getElementById('emdash-toolbar')}))
      results.views.push({path,width,...view})
      console.log(path,width,view)
      if(width===390)await page.screenshot({path:out+'phone-'+views.indexOf(path)+'.png',animations:'disabled'})
    }
  }
  await page.setViewportSize({width:1440,height:900})
  await page.goto('/?visual=edit')
  await page.waitForTimeout(440)
  for(const field of ['slides','services.0.title_zh']){
    const target=page.locator('[data-emdash-ref*="'+field+'"]').first()
    const popup=context.waitForEvent('page',{timeout:5500}).catch(()=>null)
    await target.click(field==='slides'?{position:{x:980,y:300},timeout:4500}:{timeout:4500}).catch(()=>{})
    const opened=await popup
    if(opened)await opened.waitForURL('**/_emdash/admin/content/homepages/**',{timeout:9000}).catch(()=>{})
    const openedField=opened?new URL(opened.url()).searchParams.get('field'):null
    results.fallback.push({field,openedField,inline:!!await page.locator('[data-emdash-editing]').count()})
    if(opened)await opened.close()
  }
  assert.equal((await api('/content/homepages/home'))._rev,original._rev)
  await page.goto('/products/?visual=edit')
  results.productMarkers=await page.locator('[data-emdash-ref]').count()
  assert.equal(results.productMarkers,0)
  results.complete=results.views.every(v=>v.markers&&v.overflow<=0&&v.toolbar)&&!results.errors.length
  assert.ok(results.complete)
}finally{
  await chrome?.browser.close()
  await api('/auth/logout','POST',{}).catch(()=>{})
  await server.close()
  results.end=new Date()
  writeFileSync(out+'rwd.json',JSON.stringify(results,null,2)+'\n')
}
