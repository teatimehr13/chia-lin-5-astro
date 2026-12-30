import { chromium } from 'playwright'
import { origin } from './local.mjs'
import { mkdirSync } from 'node:fs'

export async function localBrowser(site=origin) {
  const url = new URL(site)
  if (!['localhost','127.0.0.1'].includes(url.hostname)) throw new Error('Loopback tests only')
  const browser = await chromium.launch({channel: process.env.CHROMIUM_CHANNEL || 'chrome', headless:true})
  const context = await browser.newContext({locale:'zh-TW', baseURL:site, viewport:{width:1500,height:980},timezoneId:'Asia/Taipei'})
  await context.route('**/*', route=>{
    const href = new URL(route.request().url())
    return href.origin===url.origin || ['blob:','data:'].includes(href.protocol) ? route.continue() : route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  return { browser, page, context }
}
export async function adminPage(page) {
  await page.goto('/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin')
  await page.waitForURL(/\/_emdash\/admin/)
  await page.locator('a[href*="products"]').first().waitFor({state:'visible',timeout:60000})
}
export async function screenshot(page, file) {
  mkdirSync('evidence/ui',{recursive:true})
  await page.evaluate(()=>document.fonts.ready)
  await page.screenshot({path:'evidence/ui/'+file+'.png',animations:'disabled'})
}
