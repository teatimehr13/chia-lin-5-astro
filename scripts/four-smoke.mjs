import {localBrowser} from './browser.mjs'
import {mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const folder='evidence/4b/delivery/'
mkdirSync(folder,{recursive:true})
const run={started:new Date(),sites:{},errors:[],complete:false}
try{
 for (const port of [4601,4616]){
  const origin='http://localhost:'+port
  const {browser,page}=await localBrowser(origin)
  try{
   page.setDefaultTimeout(60000)
   const view=run.sites[port]={}
   page.on('pageerror',e=>run.errors.push(e.message.slice(0,170)))
   page.on('console',e=>{if(e.type()==='error')run.errors.push(e.text().slice(0,155))})
   page.on('response',r=>{if(r.status()>=400)run.errors.push([new URL(r.url()).pathname,r.status()])})
   const anonymous=await fetch(origin+'/visual-lab/')
   assert.equal(anonymous.status,404)
   if(port===4601){
    for(const [path,key] of [['/','home'],['/en/products/','english'],['/news/category/shipping/','news'],['/contact/','contact']]){
     await page.goto(path)
     await page.waitForFunction(()=>window.ChiaCatalog)
     view[key]=await page.evaluate(()=>({page:ChiaWP.page,items:ChiaWP.catalog.items.length,overflow:document.documentElement.scrollWidth>innerWidth}))
     assert.equal(view[key].overflow,false)
    }
    await page.goto('/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin/content/products')
    await page.locator('#chia-order').waitFor()
    await page.locator('tbody tr').first().waitFor()
    view.products=new URL(page.url()).pathname
    await page.locator('#chia-order').click()
    await page.locator('[data-cl-order] [data-slug]').first().waitFor()
    view.rows=Number(await page.locator('[data-cl-order] .toolrow h2 span').innerText())
    await page.screenshot({path:folder+'sorting.png'})
   }else{
    await page.goto('/_emdash/api/auth/dev-bypass?redirect=/visual-lab/')
    await page.locator('iframe').first().waitFor()
    await page.frameLocator('iframe').first().locator('#hero h1').waitFor({timeout:90000})
    await page.frameLocator('iframe').first().locator('#emdash-edit-toggle').waitFor({state:'attached'})
    await page.waitForTimeout(1200)
    view.path=new URL(page.url()).pathname
    assert.equal(view.path,'/visual-lab/')
    view.frames=page.frames().map(f=>new URL(f.url()||'about:blank').pathname)
    await page.screenshot({path:folder+'visual.png',mask:[page.locator('[data-emdash-toolbar]')]})
   }
  }finally{await browser.close()}
 }
 assert.deepEqual(run.errors,[])
 run.complete=true
}finally{
 run.end=new Date()
 writeFileSync(folder+'smoke.json',JSON.stringify(run,null,2))
 console.log(JSON.stringify(run))
}
