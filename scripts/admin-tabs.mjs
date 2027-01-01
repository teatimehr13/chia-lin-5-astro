// B48. Exercise both field navigation routes on a new local copy.
import assert from 'node:assert/strict'
import {startFour} from './four-lab.mjs'
import {localBrowser,adminPage} from './browser.mjs'

const {server,api,origin,project}=await startFour('ui',4722)
const {browser,page}=await localBrowser(origin)
const field=name=>page.locator('#field-'+name)
const lang=k=>page.locator('.cl-language select').selectOption(k)
const tab=k=>page.locator('#cl-tab-'+k).click()
const check=async(key,width)=>{
  await page.waitForFunction(id=>document.activeElement.id===id,'field-'+key)
  await page.waitForTimeout(300)
  await page.screenshot({path:'evidence/4d/'+project.id+'-tabs-'+width+'-'+key+'.png'})
  const active=page.locator('[data-cl-section][aria-selected=true]')
  assert.equal(await active.getAttribute('id'),'cl-tab-basic')
  assert(await active.evaluate(el=>{
    const tab=el.getBoundingClientRect(),bar=el.parentElement.getBoundingClientRect()
    return tab.left>=bar.left-0.5 && tab.right<=bar.right+0.5
  }))
  assert(await field(key).isVisible())
  console.log(project.id,width,key,'focused and active tab fully visible')
}
try {
  await api('/auth/me','POST',{action:'dismissWelcome'})
  await adminPage(page)
  const home=(await api('/content/homepages/home')).item
  for(const width of [390,320,1440]){
    await page.setViewportSize({width,height:844})
    await page.goto('/_emdash/admin/content/homepages/'+home.id+'?locale=zh-TW')
    await page.locator('[data-cl-translation][data-compared=true]').waitFor({state:'attached'})
    await lang('en')
    await field('heading_en').fill('')
    await lang('zh')
    await tab('regions')
    await page.locator('[data-cl-translation] [data-cl-field=heading_en]').first().click()
    await check('heading_en',width)
    await field('heading_en').fill(home.data.heading_en)
    await lang('zh')
    await field('heading_zh').fill('')
    await lang('en')
    await tab('regions')
    await page.keyboard.press('Control+s')
    await check('heading_zh',width)
    await field('heading_zh').fill(home.data.heading_zh)
  }
} finally {
  await browser.close()
  await server.close()
}
