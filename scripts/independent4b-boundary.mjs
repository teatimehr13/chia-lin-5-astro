// Shrink only the translated result set across a pagination boundary.
import {startFour} from './four-lab.mjs'
import {seedMenus} from './nav4b-seed.mjs'
import {localBrowser} from './browser.mjs'
import {writeFileSync,mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
const out='evidence/4b/independent/'
mkdirSync(out,{recursive:true})
const data={start:new Date(),links:[],errors:[]}
const {server,api,origin,project}=await startFour('verify',4641)
assert.equal(origin,'http://localhost:4641')
let browser
async function inspect(page,path) {
  const main=await page.goto(path)
  assert.equal(main.status(),200)
  await page.waitForFunction(()=>window.ChiaCatalog&&document.querySelector('#pages'))
  await page.waitForTimeout(250)
  const links=await page.evaluate(()=>({
    chips:document.querySelector('#count').textContent,
    header:document.querySelector('#mast .lang:not([hidden])')?.href||'',
    seo:document.querySelector('link[hreflang="en"]')?.href||''
  }))
  const row={path,...links}
  for (const key of ['header','seo']) if(row[key]){
    const destination=new URL(row[key])
    assert.equal(destination.origin,origin)
    const r=await fetch(destination,{redirect:'manual'})
    row[key+'Status']=r.status
  }
  data.links.push(row)
  console.log(row)
}
try {
  data.project=project.id
  await seedMenus(api)
  const lab=await localBrowser(origin)
  browser=lab.browser
  const page=lab.page
  page.setDefaultTimeout(45000)
  page.on('pageerror',err=>data.errors.push(err.message.split('?')[0].slice(0,120)))
  const index=await fetch(origin+'/index.json').then(r=>r.json())
  const first=index.find(p=>p.categories.some(g=>g.slug==='metabolic-drugs'))
  assert.ok(first)
  const path='/categories/metabolic-drugs/?catalog_page=3'
  await inspect(page,path)
  const live=await api('/content/products/'+first.slug)
  const post='/content/products/'+live.item.id
  assert.ok(!live.item.draftRevisionId&&live.item.data.english_enabled)
  data.code=first.code
  await api(post,'PUT',{_rev:live._rev,data:{english_enabled:false}})
  await api(post+'/publish','POST',{_rev:(await api(post))._rev})
  await inspect(page,path)
  await inspect(page,'/products/?q='+encodeURIComponent('嘉林')+'&catalog_page=2')
  data.ok=data.links.every(l=>[l.headerStatus,l.seoStatus].every(x=>!x||x===200))
  if(!data.ok)process.exitCode=1
} finally {
  await browser?.close()
  await api('/auth/logout','POST',{}).catch(()=>{})
  data.flags=server.flags()
  await server.close()
  data.end=new Date()
  writeFileSync(out+(data.ok?'boundary':'boundary-before')+'.json',JSON.stringify(data,null,2))
}
