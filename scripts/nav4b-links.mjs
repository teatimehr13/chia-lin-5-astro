import { seedMenus } from './nav4b-seed.mjs'
import assert from 'node:assert/strict'

export async function links({api,origin,guest,check,capture,html}) {
  assert.equal(origin,'http://localhost:4615')
  const menu='/menus/header-en'
  const root=(await api(menu)).items.find(i=>i.customUrl==='#products')
  const destination = [
    ['products','product-70','Product detail','/en/drug/chia-lin-fluoxetine-capsules-20mg/'],
    ['product_categories','pharmacy-otc','OTC group','/en/products/pharmacy-otc/'],
    ['homepages','home','Home','/en/'],
    ['site_pages','pages','Contact page','/en/contact-us/'],
    ['news','article-2516','Stocktaking news','/en/news-sample-5-en/'],
    ['news_categories','products','Product news','/en/latest-news/category/products/']
  ]
  for(const [referenceCollection,slug,label] of destination) {
    const {item}=await api('/content/'+referenceCollection+'/'+slug)
    assert.equal(item.status,'published')
    await api(menu+'/items','POST',{type:'collection',referenceCollection,referenceId:item.translationGroup,
      label,parentId:root.id})
  }
  await api(menu+'/items','POST',{type:'custom',label:'Policy',customUrl:'/privacy-policy/',parentId:root.id})
  await guest.setViewportSize({width:1440,height:900})
  await guest.goto('/en/products/')
  await guest.locator('#browse').hover()
  await guest.locator('#mega').waitFor()
  const mapped=await guest.locator('#mega .nav-tree a').evaluateAll(nodes=>nodes.map(a=>[a.innerText,a.getAttribute('href')]))
  console.log('mapped',mapped)
  for(const [,,label,href] of [...destination,['custom','','Policy','/en/privacy/']]) {
    const target=mapped.find(([name])=>name===label)?.[1]
    const status=target===href?(await fetch(origin+target)).status:0
    check('public route '+label,target===href&&status===200,{target,status})
  }
  await capture(guest,'10-references')
  const labels=await guest.locator('#catalogLinks > button').count()
  check('editor links and automatic Mega categories coexist',labels>0,{labels})
  await guest.setViewportSize({width:834,height:1112})
  await guest.locator('#hamburger').click()
  check('tablet uses same branches',await guest.locator('#mobile ul a').count()===mapped.length)
  await capture(guest,'11-tablet')
  const article='/content/news/article-2516'
  const current=await api(article)
  assert.ok(!current.item.draftRevisionId)
  const articlePath='/content/news/'+current.item.id
  await api(articlePath,'PUT',{_rev:current._rev,data:{english_enabled:false}})
  check('news draft leaves live English link', (await html('/en/')).includes('Stocktaking news'))
  await api(articlePath+'/publish','POST',{_rev:(await api(articlePath))._rev})
  check('disabling English suppresses native reference',!(await html('/en/')).includes('Stocktaking news'))
  const blank=await api(menu)
  await api(menu,'DELETE')
  const fallback=await html('/en/')
  check('whole menu removed triggers read-only legacy fallback',!fallback.includes('Policy') &&
    fallback.includes('id="browse"') && fallback.includes('/en/products/') &&
    !fallback.includes('Our network') && !fallback.includes('href="#area"'))
  await api('/menus','POST',{name:'header-en',label:blank.label,locale:blank.locale})
  const again=await seedMenus(api)
  const empty=await html('/en/')
  check('intentionally empty menu retained',!again.length&&!empty.includes('Our network')&&!empty.includes('id="browse"'))
  await guest.goto('/en/')
  check('header controls usable when no items',await guest.locator('#hamburger').isVisible())
}
