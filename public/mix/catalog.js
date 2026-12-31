'use strict'

// 共用原生跨頁導覽。篩選留在目錄網址，返回時仍可還原頁次。
const catalogEnglish = ChiaWP.catalog.lang === 'en'
const catalogText = (zh, en) => catalogEnglish ? en : zh
const escapeCatalog = ChiaCatalog.text
const catalogUrls = ChiaWP.urls
const $ = s => document.querySelector(s)
const $$ = s => [...document.querySelectorAll(s)]
const icon = name => '<i data-i="'+name+'"></i>'
const home = escapeCatalog(catalogUrls.home)
const tab = ''
const briefing = true
const {sections} = ChiaLayouts
const dialog = $('#panel')
const mast = $('#mast')
const languageLinks = mast.querySelectorAll('a[data-switch]')
const closeMenus = () => {menu('mobile',false);menu('mega',false)}
// A category opens a new document. Move only the horizontal filter strip.
if (ChiaWP.page === 'news') {
  const revealTopic = () => {
    const active = $('.nr-filters a:focus') || $('.nr-filters a[aria-current]')
    if (!active) return
    const strip = active.parentElement
    const bounds = strip.getBoundingClientRect()
    const link = active.getBoundingClientRect()
    if (link.right > bounds.right) strip.scrollLeft += Math.ceil(link.right - bounds.right)
    else if (link.left < bounds.left) strip.scrollLeft -= Math.ceil(bounds.left - link.left)
  }
  $('.nr-filters')?.addEventListener('focusin', revealTopic)
  document.fonts.ready.then(revealTopic)
  window.addEventListener('pageshow', revealTopic)
  window.addEventListener('resize', revealTopic)
}
const listing = $('#listing')
const results = $('#results')
const inspector = $('#inspection')
const {items,typeset}=ChiaCatalog
// Keep the two controls but expose each deeper choice with its path.
// Do not change the CMS tree or substitute a parent for a leaf selection.
const catalogTree=ChiaWP.catalog.tree
const categoryBySlug=new Map(catalogTree.map(c=>[c.slug,c]))
const labelFor=slug=>categoryBySlug.get(slug)?.label||''
const groups=catalogTree.filter(c=>!c.parentSlug).map(c=>c.slug)
const inquiryList=ChiaCatalog.createList(true)
const choices=inquiryList.ids
function changedSelection(){
  refreshPicks()
  if(!$('#inquiry').hidden)inquiryView.renderItems()
}
const headerTools=ChiaCatalog.headerTools(inquiryList,{
  popup,closeMenus,openList:inquiry,changed:changedSelection
})
const subgroups=new Map(groups.map(g=>[g,catalogTree.filter(c=>c.parentSlug&&c.rootSlug===g).map(c=>c.slug)]))
const categoryNav = $('#categories')
const childSelect = $('#subgroup')
const number = n => String(n).padStart(2,'0')
const valid = v => /^[A-G]$/.test(v)
const params = new URLSearchParams(location.search)
let mode = valid(params.get('view')) ? params.get('view') : 'G'
const initialFilters = ChiaWP.filter || {}
const pageSizes = [12,24,48]
// The server has already resolved legacy URLs, rank, ancestors and pagination.
const pageSize=initialFilters.size
let category=initialFilters.category, subcategory=initialFilters.subgroup
let expanded=!!category
let page=initialFilters.page
let active = -1, batch = [], pageCount = 0
const initialOrder = initialFilters.order
if (['name','brand','oldest'].includes(initialOrder) && [...$('#order').options].some(option=>option.value===initialOrder)) $('#order').value=initialOrder
$('#group').innerHTML=['',...groups].map(g=>`<option value="${escapeCatalog(g)}">${escapeCatalog(labelFor(g)||catalogText('全部分類','All categories'))}</option>`).join('')
$('#catalogLinks').innerHTML=groups.map(g=>`<button data-category="${escapeCatalog(g)}">${escapeCatalog(labelFor(g))}</button>`).join('')
$('#query').value = params.get('q') ?? params.get('s') ?? initialFilters.q ?? ''
$('#query').placeholder=ChiaCatalog.hint
function currentFilters() {
  const order = $('#order').value
  return { q: $('#query').value, category, subgroup:subcategory, size: pageSize===12 ? '' : String(pageSize),
    catalog_order: order === 'default' ? '' : order, catalog_page: page > 1 ? String(page) : '' }
}
function rememberFilters(initial,found) {
  if (ChiaWP.page !== 'catalog') return
  const selected=categoryBySlug.get(subcategory||category)
  const {q,catalog_order,size,catalog_page}=currentFilters()
  const path=selected?.url||catalogUrls.catalog
  const peer=selected?.alternate??(catalogEnglish?'/products/':'/en/products/')
  const keepPage=!q&&found.filter(p=>!p.noAlternate).length>(page-1)*pageSize
  const navigate=(path,keep=true)=>{
    const url=new URL(path,location.href)
    for(const [key,value] of Object.entries({q,catalog_page:keep&&catalog_page,size,catalog_order,view:mode!=='G'&&mode}))
      if(value)url.searchParams.set(key,value)
    return url
  }
  for(const link of languageLinks){
    link.hidden=!peer
    if(peer)link.href=navigate(peer,keepPage).href
    else link.removeAttribute('href')
  }
  if(initial)return
  const url=navigate(path)
  if(location.href!==url.href)history.replaceState(history.state,'',url)
  const canonical=$('link[rel=canonical]')
  if(!canonical)return
  const canonicalPath=path=>{
    const resolved=new URL(path,canonical.href)
    if(q)resolved.searchParams.set('q',q)
    if(catalog_page)for(const [key,value] of Object.entries({catalog_page,size,catalog_order}))
      if(value)resolved.searchParams.set(key,value)
    return resolved.href
  }
  const here=canonicalPath(path)
  const other=peer&&(!catalog_page||keepPage)?canonicalPath(peer):''
  const zh=catalogEnglish?other:here
  const title=q?catalogText('「'+q+'」的搜尋結果','Search Results for “'+q+'”'):selected?.label||catalogText('藥品','Products')
  document.title=title+(catalog_page?' · '+page:'')+' – '+$('meta[property="og:site_name"]').content
  $('meta[property="og:title"]').content=document.title
  $('meta[property="og:url"]').content=canonical.href=here
  const robots=$('meta[name=robots]')
  robots.content=!q&&robots.dataset.catalogIndex==='yes'?'index,follow':'noindex,nofollow,noarchive'
  for(const [lang,href] of Object.entries({'zh-TW':zh,en:catalogEnglish?here:other,'x-default':zh||here})){
    const link=$('link[hreflang="'+lang+'"]')
    if(!href)link?.remove()
    else if(link)link.href=href
    else document.head.append(Object.assign(document.createElement('link'),{rel:'alternate',hreflang:lang,href}))
  }
}

// 以片段保留這一次來自哪個列表。相關品項、重新整理、另開分頁都能延續，直接到站不繼承舊清單。
function readCatalogPoint(prefix) {
  if (!location.hash.startsWith(prefix)) return null
  const raw = new URLSearchParams(location.hash.slice(prefix.length))
  const code = raw.get('item')
  if (!ChiaCatalog.byCode.has(code) && !(ChiaWP.page==='product' && code && code.length<=96)) return null
  const point = new URLSearchParams({item:code})
  const group = raw.get('category')
  if (groups.includes(group)) {
    point.set('category',group)
    if (subgroups.get(group)?.includes(raw.get('subgroup'))) point.set('subgroup',raw.get('subgroup'))
  }
  if (raw.get('q')) point.set('q',raw.get('q'))
  if (pageSizes.includes(Number(raw.get('size')))) point.set('size',raw.get('size'))
  if (valid(raw.get('view'))) point.set('view',raw.get('view'))
  if (['brand','name','oldest'].includes(raw.get('catalog_order'))) point.set('catalog_order',raw.get('catalog_order'))
  if (/^[1-9]\d{0,5}$/.test(raw.get('catalog_page'))) point.set('catalog_page',raw.get('catalog_page'))
  if (/^\d{1,7}$/.test(raw.get('y'))) point.set('y',raw.get('y'))
  return point
}
const catalogPoint = ChiaWP.page === 'product' && readCatalogPoint('#from-catalog?')
function productLink(p, y) {
  const url = new URL(p.url, location.href)
  let point = catalogPoint
  if (ChiaWP.page === 'catalog') {
    point = new URLSearchParams({item:p.code})
    for (const [k,v] of Object.entries(currentFilters())) if (v) point.set(k,v)
    if (mode !== 'G') point.set('view',mode)
    if (y != null) point.set('y',String(Math.max(0, Math.round(y))))
  }
  if (point) url.hash = 'from-catalog?' + point
  return url.href
}
function returnToCatalog() {
  // 只允許本站的產品目錄，絕不採用傳入的目的網址。
  const url = new URL(catalogUrls.catalog,location.href)
  if (catalogPoint) {
    const focus = new URLSearchParams()
    for (const [k,v] of catalogPoint) {
      if (k === 'item' || k === 'y') focus.set(k,v)
      else if(k!=='category'&&k!=='subgroup')url.searchParams.set(k,v)
    }
    const group=categoryBySlug.get(catalogPoint.get('subgroup')||catalogPoint.get('category'))
    if(group)url.pathname=group.url
    url.hash = 'resume?' + focus
  }
  return url.href
}
function capturePoint(e) {
  const a = e.target.closest('a[data-product]')
  const p = a && ChiaCatalog.byCode.get(a.dataset.product)
  if (p) a.href = productLink(p,scrollY)
}
if (ChiaWP.page === 'catalog') {
  for (const type of ['pointerdown','click','contextmenu']) listing.addEventListener(type, capturePoint, true)
}
function resumeCatalog() {
  const point = readCatalogPoint('#resume?')
  if (!point) return
  const url = new URL(location.href)
  url.hash = ''
  history.replaceState(history.state,'',url)
  const target = [...listing.querySelectorAll('a[data-product]')].find(a=>a.dataset.product===point.get('item'))
  if (!target) return
  const align = () => {
    if (!target.isConnected) return
    if (point.has('y')) scrollTo({top:Number(point.get('y')),behavior:'instant'})
    const rect = target.getBoundingClientRect()
    if (!point.has('y') || rect.bottom <= mast.offsetHeight || rect.top >= innerHeight) {
      target.scrollIntoView({block:'center',behavior:'instant'})
    }
  }
  target.focus({preventScroll:true})
  align()
  const initial = scrollY
  document.fonts.ready.then(()=>{if (scrollY===initial && document.activeElement===target) align()})
}

function menu(which,open){
  const mobile = which==='mobile'
  const button = mobile?$('#hamburger'):$('#browse')
  const box = $('#'+which)
  if(box.hidden===!open)return
  box.hidden=!open
  button?.setAttribute('aria-expanded',open)
  mast.classList.toggle(which+'-open',open)
  if(mobile){
    button.setAttribute('aria-label',open?catalogText('關閉選單','Close menu'):catalogText('開啟選單','Open menu'))
    button.innerHTML=icon(open?'x':'menu-2')
    drawIcons(button)
  }
}
$('#hamburger').onclick=()=>menu('mobile',$('#mobile').hidden)
let hovered=false
const browseButton = $('#browse')
if (browseButton) {
  browseButton.onpointerenter=e=>{
    if(e.pointerType==='mouse'&&$('#mega').hidden){menu('mega',true);hovered=true}
  }
  browseButton.onclick=()=>{
    if(!hovered)menu('mega',$('#mega').hidden)
    hovered=false
  }
}
mast.onpointerleave=()=>{
  hovered=false
  if(!$('#mega').contains(document.activeElement))menu('mega',false)
}
matchMedia('(max-width:1080px)').addEventListener('change',closeMenus)
document.addEventListener('focusin',e=>{
  if(!mast.contains(e.target))closeMenus()
  else if(!e.target.closest('#mega,#browse'))menu('mega',false)
})
document.addEventListener('keydown',e=>{
  if(e.key!=='Escape'||dialog.open)return
  if(!$('#mobile').hidden)$('#hamburger').focus()
  if(!$('#mega').hidden)browseButton?.focus()
  closeMenus()
})
const photo = p=>p.photo
  ? `<span class="pack">${ChiaPhotos.tag(p.photo,'card',p.alt||p.title+catalogText('包裝',' package'))}</span>`
  : '<span class="pack"></span>'
const productName = p=>`<span class="name"><span class="maker">${escapeCatalog(p.brand)}${ChiaCatalog.duplicates.has(p.title)?catalogText(' · 品號 ',' · No. ')+escapeCatalog(p.code):''}</span><strong>${typeset(p.name)}</strong></span>`
const spec = p=>`<span class="spec">${catalogText('規格　','Package ')}${ChiaCatalog.formatSpec(p.spec||catalogText('未提供','Unavailable'))}</span>`
const full = p=>`<a href="${escapeCatalog(productLink(p))}" data-product="${escapeCatalog(p.code)}" class="details">${catalogText('完整資料','Details')} ${icon('arrow-right')}</a>`
const pickLabel = p => {
  const name = ChiaCatalog.label(p)
  return choices.has(p.id)
    ? catalogText(name+' 已加入詢價清單', name+' added to inquiry list')
    : catalogText(name+' 加入詢價清單', 'Add '+name+' to the inquiry list')
}
const pickText = on => on ? catalogText('已加入詢價','Added') : catalogText('加入詢價','Add to list')
const addButton = p=>`<button class="pick" data-pick="${p.id}" aria-pressed="${choices.has(p.id)}" aria-disabled="${choices.has(p.id)}" aria-label="${escapeCatalog(pickLabel(p))}">${icon(choices.has(p.id)?'check':'plus')}<span>${pickText(choices.has(p.id))}</span></button>`
const action = (p,label)=>`<a class="inspect" href="${escapeCatalog(productLink(p))}" data-product="${escapeCatalog(p.code)}" aria-label="${catalogText('查看 ','View ')}${escapeCatalog(ChiaCatalog.label(p))}">${label}</a>`
const itemTitle = p=>`<span class="category">${escapeCatalog(mode==='G'&&p.subgroup?p.group+' / '+p.subgroup:p.group)}</span>${productName(p)}${spec(p)}`
const cardLabel=p=>mode==='G'&&category ? labelFor(subcategory) || (p.groupSlug===category&&p.subgroup) || labelFor(category) : p.group
// Keep the SSR card links, images and layout. Add only interactive details.
function enhanceCards(holder,rows) {
  const cards=[...holder.children]
  if(!rows.length||rows.length!==cards.length||rows.some((p,i)=>p.code!==cards[i].dataset.code))return false
  cards.forEach((card,i)=>{
    const p=rows[i],a=card.querySelector('.inspect')
    a.href=productLink(p)
    a.setAttribute('aria-label',catalogText('查看 ','View ')+ChiaCatalog.label(p))
    a.querySelector('.category').textContent=cardLabel(p)
    if(ChiaCatalog.duplicates.has(p.title))a.querySelector('.maker').textContent+=catalogText(' · 品號 ',' · No. ')+p.code
    a.querySelector('strong').innerHTML=typeset(p.name)
    card.querySelector('.cap-row').innerHTML=spec(p)+addButton(p)
  })
  return true
}
function productCard(p){
  const label=cardLabel(p)
  const content=`<span class="category">${escapeCatalog(label)}</span>${photo(p)}${productName(p)}`
  return `<article data-code="${escapeCatalog(p.code)}">${action(p,content)}<div class="cap-row">${spec(p)}${addButton(p)}</div></article>`
}
function entry(p){
  if(mode==='G'||mode==='B')return productCard(p)
  const pic=photo(p)
  switch(mode){
    case 'A': return `<article>${action(p,pic+productName(p))}<div class="cap-row">${spec(p)}${addButton(p)}</div></article>`
    case 'C': return `<article>${action(p,`<span class="copy">${itemTitle(p)}</span>${pic}`)}<div class="cap-row">${addButton(p)}${full(p)}</div></article>`
    case 'D': return `<article data-row="${p.id}">${action(p,productName(p)+spec(p)+icon('arrow-up-right'))}${addButton(p)}</article>`
    case 'E': return `<button class="sample" data-sample="${p.id}" aria-pressed="${p.id===active}">${pic}<span>${typeset(p.title)}</span></button>`
    case 'F': return `<article>${action(p,pic+`<span class="copy">${productName(p)}${spec(p)}</span>`)}${addButton(p)}</article>`
  }
}
function preview(id,scroll=false){
  const p=items[id]
  if(!p)return
  active=id
  if(mode==='E'){
    inspector.innerHTML=`<div class="focus-body">${action(p,photo(p))}<div class="copy">${action(p,itemTitle(p))}<div class="cap-row">${addButton(p)}${full(p)}</div></div></div>`
    for(const button of $$('.sample'))button.setAttribute('aria-pressed',Number(button.dataset.sample)===id)
    if(scroll&&window.innerWidth<=760)inspector.scrollIntoView({block:'start'})
  }else if(mode==='D'){
    inspector.innerHTML=action(p,photo(p)+'<span class="preview-name">'+typeset(p.title)+'</span>')
  }
  drawIcons(inspector)
}
results.addEventListener('keydown',e=>{
  if(mode!=='E'||!['ArrowLeft','ArrowRight'].includes(e.key))return
  const to=batch.findIndex(p=>p.id===active)+(e.key==='ArrowRight'?1:-1)
  e.preventDefault()
  const id=batch[(to+batch.length)%batch.length].id
  preview(id)
  $('[data-sample="'+id+'"]').focus()
})
function showRow(e){
  const row=e.target.closest('[data-row]')
  if(row&&Number(row.dataset.row)!==active)preview(Number(row.dataset.row))
}
results.addEventListener('focusin',showRow)
results.addEventListener('pointerover',e=>{if(e.pointerType==='mouse')showRow(e)})

function pagination(total){
  if(total<=1)return ''
  const count=Math.min(compactPages.matches?3:5,total)
  const start=Math.max(1,Math.min(total-count+1,page-Math.floor(count/2)))
  const pages=Array.from({length:count},(_,i)=>start+i)
  const turn=(n,dir,label)=>`<button data-pg="${n}" aria-label="${label}" ${n<1||n>total?'disabled':''}>${icon('chevron-'+dir)}</button>`
  return turn(page-1,'left',catalogText('上一頁','Previous page'))+pages.map(n=>`<button data-pg="${n}" aria-label="${catalogText('第 '+n+' 頁','Page '+n)}"${n===page?' aria-current="page"':''}>${n}</button>`).join('')+turn(page+1,'right',catalogText('下一頁','Next page'))
}
// Keep the controls in place while filtering so an expanded branch retains keyboard focus.
function buildCategories(){
  const rail=mode==='A'||mode==='G'
  listing.classList.toggle('with-rail',rail)
  listing.classList.toggle('with-cards',mode==='B'||mode==='G')
  categoryNav.innerHTML=(rail?'<h2>'+catalogText('產品分類','Product categories')+'</h2>':'')+['',...groups].map((g,i)=>{
    const children=mode==='G'&&subgroups.get(g)
    const nested=children?.length
    const toggle=nested?` aria-controls="branch-${i}" aria-expanded="false"`:''
    const end=mode!=='G'?'<span class="category-count"></span>':nested?icon('chevron-down'):''
    const button=`<button data-category="${escapeCatalog(g)}"${toggle}><span>${escapeCatalog(labelFor(g)||catalogText('全部產品','All products'))}</span>${end}</button>`
    if(!nested)return button
    return button+`<div class="subgroups" id="branch-${i}" role="group" aria-label="${escapeCatalog(labelFor(g))}${catalogText('子分類',' subcategories')}" hidden>`+
      children.map(name=>`<button data-subgroup="${escapeCatalog(name)}"><span>${escapeCatalog(categoryBySlug.get(name).option)}</span></button>`).join('')+'</div>'
  }).join('')
  drawIcons(categoryNav)
}
function updateCategories(matches,child){
  if(mode!=='G'){
    const counts=new Map([['',matches.length]])
    for(const p of matches)counts.set(p.groupSlug,(counts.get(p.groupSlug)||0)+1)
    for(const label of categoryNav.querySelectorAll('.category-count')){
      label.textContent=counts.get(label.parentElement.dataset.category)||0
    }
  }
  for(const btn of categoryNav.querySelectorAll('button')){
    const {category:parent,subgroup}=btn.dataset
    const selected=subgroup?child===subgroup&&!btn.parentElement.hidden:category===parent&&!child
    btn.setAttribute('aria-pressed',selected)
    if(btn.hasAttribute('aria-controls')){
      const open=category===parent&&expanded
      btn.setAttribute('aria-expanded',open)
      btn.nextElementSibling.hidden=!open
    }
  }
  $('#group').value=category
  const options=mode==='G'&&subgroups.get(category)
  childSelect.parentElement.hidden=!options?.length
  if(options?.length){
    childSelect.innerHTML='<option value="">'+catalogText('全部子分類','All subcategories')+'</option>'+options.map(name=>
      `<option value="${escapeCatalog(name)}">${escapeCatalog(categoryBySlug.get(name).option)}</option>`).join('')
    childSelect.value=child
  }
}
function render(initial=false){
  if(initial||listing.dataset.view!==mode)buildCategories()
  listing.dataset.view=mode
  const q=$('#query').value
  const queryItems=ChiaCatalog.search(q)
  const child=subcategory
  updateCategories(queryItems,child)
  const found=queryItems.filter(p=>!category||p.groupSlugs.includes(child||category))
  const key=$('#order').value
  if(key==='oldest')found.reverse()
  if(key==='name'||key==='brand')found.sort((a,b)=>a[key].localeCompare(b[key],catalogEnglish?'en':'zh-TW',{numeric:true})||a.id-b.id)
  pageCount=Math.ceil(found.length/pageSize)
  page=Math.max(1,Math.min(pageCount,page))
  batch=found.slice((page-1)*pageSize,page*pageSize)
  $('#count').textContent=catalogText('共 '+found.length+' 項',found.length+(found.length===1?' item':' items'))
  $('#group-title').textContent=labelFor(child||category)||(q?catalogText('搜尋結果','Search results'):catalogText('全部產品','All products'))
  if(!batch.some(p=>p.id===active))active=batch[0]?.id??-1
  inspector.innerHTML=''
  inspector.hidden=!batch.length||!['D','E'].includes(mode)
  if(!inspector.hidden)preview(active)
  if(!(initial&&mode==='G'&&enhanceCards(results,batch)))results.innerHTML=batch.length?batch.map(entry).join(''):`<div class="empty"><h3>${catalogText('找不到符合的產品','No products found')}</h3><p>${catalogText('請更換關鍵字或選擇其他分類。','Try a different keyword or category.')}</p><button class="outline" data-reset>${catalogText('顯示全部產品','Show all products')}</button></div>`
  $('#pages').innerHTML=pagination(pageCount)
  drawIcons(results)
  drawIcons($('#pages'))
  rememberFilters(initial,found)
}
function goToResults(){
  const target=mode==='E'&&innerWidth<=760&&!inspector.hidden?inspector:$('.summary')
  if(target.getBoundingClientRect().top<mast.offsetHeight ||target.getBoundingClientRect().top>innerHeight*.52){
    target.scrollIntoView({block:'start',behavior:'instant'})
  }
}
function refreshPicks(){
  inquiryList.save()
  headerTools.update()
  for(const btn of $$('[data-pick]')){
    const on=choices.has(Number(btn.dataset.pick))
    btn.setAttribute('aria-pressed',on)
    btn.setAttribute('aria-disabled',on)
    const label=pickText(on)
    btn.setAttribute('aria-label',pickLabel(items[Number(btn.dataset.pick)]))
    btn.innerHTML=icon(on?'check':'plus')+'<span>'+label+'</span>'
    drawIcons(btn)
  }
}
function popup(title,body){
  closeMenus()
  $('#dialogTitle').textContent=title
  $('#content').innerHTML=body
  drawIcons(dialog)
  if(!dialog.open)dialog.showModal()
  dialog.scrollTop=0
}
function inquiry(){
  const selected=[...choices].map(id=>items[id])
  const remove = catalogText('移除', 'Remove')
  const rows = selected.map(p=>
    `<div>${photo(p)}<span>${typeset(p.title)}${ChiaCatalog.summary(p)}</span>` +
    `<button data-remove="${p.id}" aria-label="${remove} ${escapeCatalog(ChiaCatalog.label(p))}">${remove}</button></div>`).join('')
  const warning = inquiryList.unavailable.size
    ? '<p>'+catalogText('部分品項無法核對，請切回原語言確認或重新選擇。','Some products could not be verified. Switch back to the original language or select them again.')+'</p>' : ''
  const empty = '<p>'+catalogText('詢價清單中還沒有產品。','Your inquiry list is empty.')+
    '</p><a id="back" class="outline" href="'+escapeCatalog(catalogUrls.catalog)+'">'+catalogText('前往全部品項','View all products')+'</a>'
  const copy = rows ? '<button id="copy">'+catalogText('複製清單','Copy list')+'</button>' : ''
  const target=ChiaWP.page==='inquiry'&&!$('#iq-complete')?'#iq-items':catalogUrls.inquiry
  const open = target && `<a href="${escapeCatalog(target)}" data-inquiry>${catalogText('填寫詢價單','Inquiry form')} ${icon('arrow-right')}</a>`
  const content = warning + '<div class="results">'+rows+'</div><div class="options">'+copy+
    '<button id="clearList">'+catalogText('清空清單','Clear list')+'</button>'+open+'</div>'+
    '<textarea hidden readonly aria-label="'+catalogText('詢價內容','Inquiry details')+'"></textarea><p role="status" id="notice"></p>'
  popup(catalogText('詢價清單','Inquiry list'), rows||warning ? content : empty)
  if ($('#back')) return
  $('#clearList').onclick=()=>{
    if(!confirm(catalogText('確定要清空詢價清單嗎？','Clear your inquiry list?')))return
    inquiryList.clear()
    changedSelection()
    inquiry()
    $('#back').focus()
  }
  if (rows) $('#copy').onclick=async()=>{
    const text=selected.map(ChiaCatalog.copyLine).join('\n')
    const notice=$('#notice'), box=$('dialog textarea')
    try{
      await navigator.clipboard.writeText(text)
      notice.textContent=catalogText('已複製清單。','List copied.')
    }catch{
      box.hidden=false
      box.value=text
      box.select()
      notice.textContent=catalogText('請使用裝置的複製功能。','Use your device’s Copy command.')
    }
  }
}
$('#close').onclick=()=>dialog.close()
dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()})
$('#query').oninput=()=>{page=1;render()}
function selectCategory(next,toggle=false){
  expanded=!toggle||category!==next||!expanded
  category=next
  subcategory=''
  page=1
  render()
}
function selectSubcategory(next){
  subcategory=next
  expanded=true
  page=1
  render()
  goToResults()
}
$('#group').onchange=e=>{
  selectCategory(e.target.value)
  if(childSelect.parentElement.hidden)goToResults()
  else $('.catalog-filters').scrollIntoView({block:'nearest'})
}
childSelect.onchange=e=>selectSubcategory(e.target.value)
$('#order').onchange=()=>{page=1;render()}
document.addEventListener('click',e=>{
  const btn=e.target.closest('button,a')
  if(!e.composedPath().includes(mast))closeMenus()
  if(!btn)return
  const d=btn.dataset
  // 新分頁和阻擋儲存的瀏覽器仍能將選品帶至站內頁面。
  if(btn.matches('a') && btn.origin===location.origin && (!btn.hash || btn.pathname!==location.pathname)){
    const target=new URL(btn.href)
    inquiryList.transfer(target,!inquiryList.save()||btn.target==='_blank'||e.ctrlKey||e.metaKey||e.shiftKey)
    btn.href=target.href
  }
  if(ChiaWP.page==='inquiry' && !$('#iq-complete') && (btn.getAttribute('href')==='#iq-items'||btn.matches('#mast a[data-inquiry]')) &&
      !e.ctrlKey&&!e.metaKey&&!e.shiftKey){
    e.preventDefault()
    if(dialog.open)dialog.close()
    closeMenus()
    $('#iq-items').scrollIntoView({block:'start'})
    return
  }
  if('search' in d)return headerTools.search(btn.classList.contains('iq-add'))
  if(ChiaWP.page!=='catalog'&&'category' in d){
    const url=new URL(catalogUrls.catalog,location.href)
    if(d.category)url.pathname=categoryBySlug.get(d.category).url
    inquiryList.transfer(url,!inquiryList.save())
    location.assign(url.href)
    return
  }
  if('category' in d||'reset' in d){
    if(mast.contains(btn)||'reset' in d)$('#query').value=''
    closeMenus()
    selectCategory(d.category||'',btn.hasAttribute('aria-controls'))
    if(btn.getAttribute('aria-expanded')==='true')btn.nextElementSibling.scrollIntoView({block:'nearest'})
    else if(mode==='F'&&category&&innerWidth<761) $('.summary').scrollIntoView({block:'start'})
    else goToResults()
  }else if('subgroup' in d){
    selectSubcategory(d.subgroup)
  }else if('pg' in d){
    page=Number(d.pg);render();goToResults()
    $('#pages [aria-current]')?.focus({preventScroll:true})
  }else if('sample' in d){
    preview(Number(d.sample),true)
  }else if('pick' in d||'remove' in d){
    const id=Number(d.pick??d.remove)
    if(!items[id])return
    if('remove' in d)return headerTools.removeItem(id)
    headerTools.addItem(id)
  }else if('list' in d)inquiry()
})
const compactPages=matchMedia('(max-width: 375px)')
if(ChiaWP.page==='catalog')compactPages.addEventListener('change',()=>{
  $('#pages').innerHTML=pagination(pageCount)
  drawIcons($('#pages'))
})
window.addEventListener('pageshow',e=>{
  if(!e.persisted)return
  inquiryList.restore()
  refreshPicks()
  if(dialog.open){
    if($('#hits'))headerTools.search()
    else inquiry()
  }
  if(!$('#inquiry').hidden)inquiryView.renderItems()
})
drawIcons()
listing.hidden=ChiaWP.page!=='catalog'
if(!listing.hidden){
  render(true)
  resumeCatalog()
  if(location.hash==='#query')$('#query').focus()
}
if(choices.size)refreshPicks()
