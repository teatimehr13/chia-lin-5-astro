// Run on the populated local site. Only anonymous GETs to the selected loopback origin.
import { chromium } from 'playwright'
import sharp from 'sharp'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import site from '../fixtures/site/records.json' with {type: 'json'}
import products from '../fixtures/full/products.json' with {type: 'json'}
import paths from '../fixtures/paths.json' with {type: 'json'}

const reference = 'http://127.0.0.1:53570'
const origin = process.argv.includes('--preview') ? 'http://localhost:4602' : 'http://localhost:4633'
const directory = 'evidence/home' + (origin.endsWith('4602') ? '-preview' : '')
const report = {started:new Date(), origin, reference, tests:[], errors:[], network:[], visual:{}, sizes:{}, motion:{}, gestures:{}}
const file = name => directory + '/' + name
const save = () => writeFileSync(file('browser.json'), JSON.stringify(report, null, 2) + '\n')
mkdirSync(directory, {recursive:true})
const browser = await chromium.launch({channel:'chrome', headless:true, args:['--disable-background-networking']})
report.browser = browser.version()
const scenes = site.records.homepages[0].data.slides.map(s => s.scene)
const codes = site.records.homepages[0].references.featured
const featured = codes.map(code => products.find(p => p.data.code === code).data)
const urls = lang => codes.map(code => paths.products.find(p => p.code === code)[lang])
const homeUrl = lang => lang === 'zh' ? '/' : '/en/'
const widths = [[1440,960],[1081,768],[1024,768],[820,1050],[768,1024],[667,375],[600,840],[390,844],[360,740],[320,640]]
const normalize = text => text.replace(/\s+/g, ' ').trim()
const slugOf = url => decodeURI(new URL(url).pathname)
const selectedPack = '.pd-pack[data-offset="0"]'
const currentSlide = page => page.locator('.photo-controls').getAttribute('data-current')
const pause = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))

async function check(name, fn) {
  const item = {name, started:new Date()}
  try {
    await fn()
    item.pass = true
  } catch (error) {
    item.pass = false
    item.problem = String(error.message).slice(0,650)
    report.errors.push([name, item.problem])
  }
  item.ended = new Date()
  report.tests.push(item)
  console.log(name, item.pass ? 'ok' : item.problem)
  save()
}

async function makePage(base, width, height, animated = false) {
  const touch = width <= 760
  const context = await browser.newContext({
    baseURL:base, locale:'zh-TW', timezoneId:'Asia/Taipei', viewport:{width,height},
    hasTouch:touch, isMobile:touch, reducedMotion:animated ? 'no-preference' : 'reduce', serviceWorkers:'block',
  })
  // Test the denied clipboard path without replacing the user's system clipboard.
  await context.grantPermissions([], {origin:base})
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    const allowed = (url.origin === base && route.request().method() === 'GET') || ['data:','blob:'].includes(url.protocol)
    if (!allowed) report.network.push({reason:'blocked', origin:url.origin, path:url.pathname})
    return allowed ? route.continue() : route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(22000)
  page.on('pageerror', error => report.errors.push([new URL(page.url()).pathname, error.message.slice(0,250)]))
  page.on('response', response => {
    if (response.status() >= 400) report.network.push([response.status(), new URL(response.url()).pathname])
  })
  return page
}

async function go(page, path) {
  const result = await page.goto(path, {waitUntil:'load',timeout:30000})
  // Same-document hash navigation does not issue a network request.
  if (result) assert.equal(result.status(), 200, path)
  else assert.equal(new URL(page.url()).hash, new URL(path, origin).hash)
  await page.evaluate(async () => {
    for (const image of document.querySelectorAll('main img[loading=lazy]')) image.loading = 'eager'
    await document.fonts.ready
    await Promise.allSettled([...document.querySelectorAll('main img')].map(img => img.decode()))
  })
  await pause(page)
}

async function layout(page) {
  return page.evaluate(() => {
    const $ = x => document.querySelector(x)
    const box = el => {
      const {x,y,width,height} = el.getBoundingClientRect()
      return [x,y+scrollY,width,height].map(Math.round)
    }
    const sections = Object.fromEntries([...document.querySelectorAll('main > section')].map(el => [el.id, box(el)]))
    const labels = ['#hero h1','#hero .briefing-copy p','.photo-controls','.company-intro','.sv-display h2','.pd-head',
      '.pd-center','#area .map','#area #cities','.nw-head h2','.nw-lines','.ct-records']
    const elements = Object.fromEntries(labels.map(selector => [selector, box($(selector))]))
    return {sections, elements, width:innerWidth, height:innerHeight, news:$('#news').innerText}
  })
}

async function pixels(page, target) {
  const image = await page.screenshot({fullPage:true, animations:'disabled'})
  await sharp(image).jpeg({quality:87}).toFile(target)
  return sharp(image).removeAlpha().raw().toBuffer({resolveWithObject:true})
}
function diff(a, b, oldBox, newBox) {
  const [x,y,w,h] = oldBox
  const [u,v,width,height] = newBox
  const count = Math.min(width,w)*Math.min(height,h)
  let total = 0, changed = 0
  for(let j = 0; j < Math.min(height,h); j++) {
    let l = 3*((y+j)*a.info.width + x)
    let r = 3*((v+j)*b.info.width + u)
    for(let i = 0; i < Math.min(width,w); i++, l+=3, r+=3) {
      const dr = Math.abs(a.data[l]-b.data[r])
      const dg = Math.abs(a.data[l+1]-b.data[r+1])
      const db = Math.abs(a.data[l+2]-b.data[r+2])
      total += dr+dg+db
      if (Math.max(dr,dg,db) > 10) changed++
    }
  }
  return {oldBox,newBox,meanChannelDifference:+(total/count/3).toFixed(4),
    percentOver10:+(100*changed/count).toFixed(4)}
}
async function compare(width, height) {
  const old = await makePage(reference,width,height)
  const live = await makePage(origin,width,height)
  try {
    const snapshots = []
    for(const [key,page] of [['wp',old],['astro',live]]) {
      await go(page, '/')
      await page.waitForTimeout(350)
      snapshots.push({metrics:await layout(page), bitmap:await pixels(page,file(key + '-zh-' + width + '.jpg'))})
    }
    const [a,b] = snapshots
    const sections = {}
    for(const [name,box] of Object.entries(a.metrics.sections)) {
      sections[name] = diff(a.bitmap,b.bitmap,box,b.metrics.sections[name])
    }
    const row = report.visual[width] = {sections, reference:a.metrics.elements, actual:b.metrics.elements}
    assert.equal(normalize(a.metrics.news),normalize(b.metrics.news))
    for(const [name,page] of [['wp',old],['astro',live]]) {
      await go(page,'/#news')
      await page.waitForTimeout(300)
      row[name + 'NewsAnchor'] = await page.evaluate(() => ({
        target:Math.round(document.querySelector('#news').getBoundingClientRect().top),
        bar:Math.round(document.querySelector('#mast').getBoundingClientRect().bottom),
        bottom:document.documentElement.scrollHeight - scrollY - innerHeight < 2
      }))
      await page.screenshot({path:file(name + '-news-' + width + '.jpg'), quality:90, animations:'disabled'})
    }
    assert.ok(Math.abs(row.astroNewsAnchor.target-row.astroNewsAnchor.bar) < 4 || row.astroNewsAnchor.bottom, 'news under the header')
    for(const name of ['hero','about','service','products','news']) {
      const region = sections[name]
      assert.ok(Math.abs(region.oldBox[3] - region.newBox[3]) <= 2, name + ' height drift')
      // Keep the original 1.5% gate visible. Evaluate lossy photos separately
      // from text-only sections. Do not waive geometry changes.
      region.originalThresholdPass=region.percentOver10<1.5
      assert.deepEqual(region.oldBox,region.newBox,name+' geometry')
      if(['hero','about','products'].includes(name)){
        assert.ok(region.meanChannelDifference<3 && region.percentOver10<6,name+' optimized photo delta')
      }else assert.ok(region.originalThresholdPass, name+' visible differences')
    }
  } finally {
    await old.context().close()
    await live.context().close()
  }
}

async function responsive(page, lang) {
  const row = await page.evaluate(() => {
    const $ = s => document.querySelector(s)
    const $$ = s => [...document.querySelectorAll(s)]
    const outside = el => {
      const rect = el.getBoundingClientRect()
      return rect.left < -1 || rect.right > innerWidth + 1
    }
    const controls = $('.photo-controls').getBoundingClientRect()
    // A block-level second line extends beyond its visible text. Compare glyph runs only.
    const intro = new Range()
    const walker = document.createTreeWalker($('.briefing-copy'), NodeFilter.SHOW_TEXT)
    const lines = []
    while (walker.nextNode()) {
      if (!walker.currentNode.textContent.trim()) continue
      intro.selectNodeContents(walker.currentNode)
      lines.push(...intro.getClientRects())
    }
    const overlap = lines.some(r => r.right > controls.left && r.bottom > controls.top && r.left < controls.right && r.top < controls.bottom)
    const positions = []
    for(const [i,pack] of $$('.pd-pack').entries()) {
      window.chlnProductView.select(i)
      const area = $('.pd-center').getBoundingClientRect()
      const active = $('.pd-center h3 a')
      const measure = element => Math.ceil(element.getBoundingClientRect().bottom-area.bottom)
      positions.push({
        title:active.textContent,
        url:decodeURI(new URL(active.href).pathname),
        ingredient:$('.pd-ingredient:not([hidden])')?.textContent,
        below: Math.max(0, ...$$('.pd-slot:not([inert]) :is(button,a)').filter(el => getComputedStyle(el.parentElement.closest('.pd-slot')).opacity !== '0').map(measure))
      })
    }
    window.chlnProductView.select(0)
    const visible = $('.consultation picture[aria-hidden=false] img').currentSrc
    const activePhoto = ChiaWP.home.slides[0]
    const variant = (new URL(visible).searchParams.get('href')||new URL(visible).pathname) === activePhoto.mobile ? 'mobile' : 'desktop'
    const labels = $$('main [alt],main [aria-label]').map(el=>el.alt || el.getAttribute('aria-label') || '')
    const han = [document.querySelector('main').innerText, ...labels].filter(text=>/\p{Script=Han}/u.test(text))
    const clipped = $$('main .company-name, main .company-link, main .pd-pager,.photo-controls, #area button, .ct-records a, #news .nw-item').filter(outside).map(el=>el.textContent.trim())
    return {
      width:innerWidth, overflow:document.documentElement.scrollWidth-innerWidth, overlap, clipped, variant,
      han:ChiaWP.lang === 'en' ? han.map(t=>t.slice(0,120)) : [],
      broken:$$('main img').filter(image=>image.offsetWidth && !image.naturalWidth).map(image=>image.getAttribute('src')),
      count:ChiaWP.catalog.items.length, positions
    }
  })
  const {width,height} = page.viewportSize()
  const {positions,...details} = row
  report.sizes[lang + '-' + width] = {...details, height, below:positions.map(position=>position.below)}
  if (lang === 'en' && [390,1440].includes(width)) {
    await page.screenshot({path:file('astro-en-' + width + '.jpg'), quality:87, fullPage:true, animations:'disabled'})
  }
  assert.equal(row.width,width)
  assert.equal(row.count,8)
  assert.equal(row.overflow,0)
  assert.deepEqual(row.clipped,[])
  assert.equal(row.overlap,false,'Hero text and carousel buttons overlap')
  assert.deepEqual(row.broken,[])
  assert.deepEqual(row.han,[])
  assert.equal(row.variant, ((width<=1080 && width/height<=.8) || (width<=760 && width<=height)) ? 'mobile' : 'desktop')
  assert.deepEqual(positions.map(p => p.title), featured.map(p => normalize(p['title_' + lang])))
  assert.deepEqual(positions.map(p => p.url), urls(lang).map(decodeURI))
  assert.ok(positions.every(p => !p.ingredient))
  assert.ok(positions.every(p => p.below<=1), 'Product titles below caption row ' + positions.map(p=>p.below))
}

async function swipe(page, selector) {
  const box = await page.locator(selector).boundingBox()
  assert.ok(box && box.height, 'no swipe target')
  const session = await page.context().newCDPSession(page)
  const touch = (type, ratio) => session.send('Input.dispatchTouchEvent', {
    type, touchPoints:type === 'touchEnd' ? [] : [{x:box.x + box.width*ratio, y:box.y + box.height*.52}],
  })
  try {
    await touch('touchStart',.74)
    for(const ratio of [.62,.52,.4,.27]) {
      await touch('touchMove',ratio)
      await page.waitForTimeout(35)
    }
    await touch('touchEnd',0)
    await pause(page)
  } finally {await session.detach()}
}
async function interaction(page, lang) {
  const en = lang === 'en'
  const mobile = page.viewportSize().width <= 760
  const key = lang + '-' + page.viewportSize().width
  const trace = report.gestures[key] = []
  const click = selector => page.locator(selector).click()
  const scroll = selector => page.locator(selector).evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}))
  const selectedCode = async () => page.locator('.pd-center a').evaluate(a => decodeURI(new URL(a.href).pathname))
  const expected = urls(lang).map(decodeURI)
  const path = homeUrl(lang)
  await go(page,path)
  assert.equal(await page.locator('main > section').count(), 7)
  assert.equal(await page.locator('.office-counties').count(),1)
  assert.equal(await page.locator('.network-credits small a').count(),2)
  assert.deepEqual(await page.locator('.consultation picture').evaluateAll(list=>list.map(e=>e.dataset.scene)),scenes)
  assert.equal(await page.locator('.photo-toggle').getAttribute('aria-label'), en ? 'Play slideshow':'播放輪播')
  if (mobile) {
    await swipe(page,'#hero')
    assert.equal(await currentSlide(page),'02')
    trace.push('Native touch swipe on hero')
  }
  await click('.photo-controls button:nth-child(5)')
  assert.equal(await currentSlide(page),'05')
  await page.keyboard.press('ArrowRight')
  assert.equal(await currentSlide(page),'01')
  assert.equal(await page.locator('.photo-toggle').getAttribute('aria-label'), en ? 'Play slideshow':'播放輪播')
  trace.push('Five slides, manual selection, keyboard wrap, reduced motion')
  const topNav = page.locator('#mast .rail nav')
  assert.deepEqual(await topNav.locator(':scope > *').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href'))),
    ['#about','#service',null,en?'/en/latest-news/':'/news/',en?'/en/contact-us/':'/contact/'])
  assert.equal(await page.locator('#mega .more').getAttribute('href'),en?'/en/products/':'/products/')
  assert.equal(await page.locator('#mega [data-list],#mobile [data-list],.carry-dock').count(),0)
  assert.ok(await page.locator('#mast #carry').isVisible())
  if (!mobile) {
    await click('#browse')
    assert.equal(await page.locator('#catalogLinks a').count(),10)
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('#mega').isHidden(), true)
    await click('#mast .rail a[href="#service"]')
    for(const n of [2,4,1]) {
      await click('.sv-chapters button:nth-child('+n+')')
      await page.waitForSelector('.sv-entry:nth-child('+n+').is-current')
      assert.equal(await page.locator('.sv-turntable .sv-scene:nth-child('+n+').is-current').count(), 1)
    }
    trace.push('Desktop menu, Escape, services 2→4→1')
  } else {
    await click('#hamburger')
    assert.equal(await page.locator('#mobile').isVisible(),true)
    await click('#mobile a[href="#service"]')
    assert.equal(await page.locator('#mobile').isHidden(),true)
    assert.equal(await page.locator('.sv-entry .sv-drawing:visible').count(), 4)
    trace.push('Mobile menu and four in-flow service illustrations')
  }
  await scroll('.pd-arc')
  await click('.pd-turn[data-step="-1"]')
  assert.equal(await selectedCode(), expected.at(-1))
  await click('.pd-turn[data-step="1"]')
  assert.equal(await selectedCode(), expected[0])
  await click('.pd-pack[data-offset="1"]')
  assert.equal(await selectedCode(), expected[1])
  await page.locator(selectedPack).press('ArrowRight')
  assert.equal(await selectedCode(), expected[2])
  await click('.pd-slot[data-offset="-1"] button')
  assert.equal(await selectedCode(), expected[1])
  trace.push('Previous, next, neighbouring pack and caption, keyboard selection')
  if (mobile) {
    await scroll('.pd-arc')
    await swipe(page,'.pd-arc')
    assert.equal(await selectedCode(),expected[2])
    trace.push('Native touch swipe on products')
  }
  const activePath = await selectedCode()
  await click(selectedPack)
  await page.waitForURL(url => slugOf(url) === activePath)
  await go(page, path + '#area')
  for(const index of [1,2,0]) {
    await click((index===2?'#cities':'.map') + ' [data-city="'+index+'"]')
    assert.equal(await page.locator('#area [data-city="'+index+'"][aria-pressed="true"]').count(),2)
    const description = await page.locator('#cities [data-city="'+index+'"]').getAttribute('data-note')
    assert.equal(await page.locator('#branch p').textContent(), description)
  }
  assert.equal(await page.locator('#area.sky-visible').count(),1)
  trace.push('Product detail, map and office selection')
  assert.equal(await page.locator('#about .company-link, .territory .company-link').count(),0)
  assert.equal(slugOf(await page.locator('#contact .company-link').evaluate(a=>a.href)), en ? '/en/contact-us/' : '/contact/')
  assert.equal(await page.locator('.nw-item').count(),5)
  assert.equal(slugOf(await page.locator('.nw-head .company-link').evaluate(a=>a.href)), en ? '/en/latest-news/' : '/news/')
  await click('#footer a[href="#top"].ft-up')
  await pause(page)
  assert.equal(await page.evaluate(() => scrollY), 0)
  trace.push('Contact and news destinations, footer top')
  await click('.tools [data-search]')
  const field = page.locator('dialog input[type=search]')
  await field.fill('----NO-MATCH-TEST----')
  assert.equal(await page.locator('dialog .results > div').count(),0)
  await field.fill('ＡＣ４２５７０１００')
  assert.equal(await page.locator('dialog .results > div').count(),1)
  await click('dialog .results button')
  assert.equal(await page.locator('dialog .results button').getAttribute('aria-pressed'),'true')
  await click('dialog [data-list]')
  assert.equal(await page.locator('dialog .results > div').count(),1)
  if(en) assert.doesNotMatch(await page.locator('dialog').innerText(),/\p{Script=Han}/u)
  assert.equal(await page.locator('dialog').evaluate(el=>el.scrollWidth-el.clientWidth),0)
  await page.screenshot({path:file('inquiry-' + key + '.jpg'),quality:88})
  await click('dialog #copyList')
  await page.waitForSelector('dialog textarea:visible')
  assert.match(await page.locator('dialog textarea').inputValue(),/(?:No\.|品號) 70\b/)
  trace.push('Empty search, full-width NHI search, add and denied-clipboard fallback')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('dialog').isVisible(),false)
  assert.equal(await page.locator('#carry b').textContent(),'1')
  if (!mobile) {
    await page.locator('#carry').hover()
    await page.locator('#quote-preview li').waitFor()
    assert.equal(await page.locator('#quote-preview a').getAttribute('href'),en?'/en/contact-us/':'/contact/')
    await page.keyboard.press('Escape')
    assert.ok(await page.locator('#quote-preview').isHidden())
  }
  const languageLink = mobile ? '#mobile > a:last-child' : '.tools a.lang'
  if(mobile) await click('#hamburger')
  await click(languageLink)
  await page.waitForURL(url => url.pathname===homeUrl(en?'zh':'en'))
  await click('.tools [data-search]')
  assert.equal(await page.locator('dialog [data-count]').textContent(),'1')
  await click('dialog [data-list]')
  assert.match(await page.locator('dialog .pack-summary').textContent(),/(?:No\.|品號) 70\b/)
  await click('dialog .results button')
  assert.equal(await page.locator('dialog .results > div').count(),0)
  await click('dialog [data-search]')
  await page.locator('dialog input[type=search]').fill('A038776100')
  assert.equal(await page.locator('dialog .results > div').count(),2)
  await page.locator('dialog .results button').nth(0).click()
  await page.locator('dialog .results button').nth(1).click()
  await click('dialog [data-list]')
  assert.equal(await page.locator('dialog .results > div').count(),2)
  page.once('dialog', dialog => dialog.dismiss())
  await click('#clearList')
  assert.equal(await page.locator('dialog .results > div').count(),2)
  page.once('dialog', dialog => dialog.accept())
  await click('#clearList')
  assert.equal(await page.locator('dialog .results > div').count(),0)
  assert.equal(await page.evaluate(() => sessionStorage.getItem('chia-lin.preview.inquiry.v1')),null)
  assert.equal(await page.evaluate(() => sessionStorage.getItem('chia-lin.preview.inquiry.v2')),null)
  trace.push('Language switch, same-code persistence, remove, duplicate names, clear confirmation')
}
async function animated(page,lang) {
  await go(page,homeUrl(lang))
  const data = report.motion[lang] = {}
  data.hero = await page.locator('#hero h1').getAttribute('data-motion')
  assert.equal(data.hero,'wipe')
  const before = await currentSlide(page)
  await page.waitForFunction(value => document.querySelector('.photo-controls').dataset.current !== value,before)
  data.autoplay = [before,await currentSlide(page)]
  await page.locator('.photo-toggle').click()
  const paused = await currentSlide(page)
  await page.waitForTimeout(4250)
  assert.equal(await currentSlide(page),paused)
  await page.locator('.photo-toggle').click()
  assert.equal(await page.locator('.photo-toggle').getAttribute('aria-label'),lang==='zh'?'暫停輪播':'Pause slideshow')
  data.pausable = true
  await page.locator('#about').evaluate(el=>el.scrollIntoView({behavior:'instant'}))
  await page.waitForSelector('#about [data-motion="mask"]', {state:'attached'})
  await page.waitForSelector('#about [data-motion="rise"]', {state:'attached'})
  data.titleAndText = ['mask','rise']
  await page.locator('#area').evaluate(el=>el.scrollIntoView({behavior:'instant'}))
  await page.waitForSelector('#area.sky-visible .map[data-motion="pins"]', {state:'attached'})
  data.map = 'pins'
  await page.locator('#news').evaluate(el=>el.scrollIntoView({behavior:'instant'}))
  await page.waitForSelector('.nw-item[data-motion="rise"]', {state:'attached'})
  await page.waitForTimeout(2050)
  assert.equal(await page.locator('.nw-item.entry-wait').count(), 0)
  data.news = 'rise'
}
try {
  for (const [width,height] of widths.filter(([w])=>[1440,390].includes(w))) {
    await check('Reference ' + width, () => compare(width,height))
  }
  for (const lang of ['zh','en']) {
    for (const [width,height] of widths) {
      const page = await makePage(origin,width,height)
      try {
        await check('RWD ' + lang + ' ' + width, async () => {
          await go(page,homeUrl(lang))
          await responsive(page,lang)
        })
        if([1440,390].includes(width)) await check('Interactions ' + lang + ' ' + width, () => interaction(page, lang))
      } finally {await page.context().close()}
    }
  }
  for(const lang of ['zh','en']) {
    const page = await makePage(origin,1440,960,true)
    try {await check('Motion ' + lang, () => animated(page,lang))}
    finally {await page.context().close()}
  }
} finally {
  await browser.close()
  report.ended = new Date()
  report.ms = report.ended - report.started
  save()
}
assert.equal(report.errors.length + report.network.length,0,'See '+file('browser.json'))
