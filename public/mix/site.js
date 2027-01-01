'use strict'

const $ = s => document.querySelector(s)
const $$ = s => [...document.querySelectorAll(s)]
const {sections} = ChiaLayouts
const blocks = sections.map(([id]) => document.getElementById(id))
const home = ChiaWP.urls.home
const icon = name => '<i data-i="' + name + '"></i>'
const tab = ''
const briefing = true
const ui = (zh, en) => ChiaWP.lang === 'en' ? en : zh
const dialog = $('dialog')
const mast = $('#mast')
const motion = matchMedia('(prefers-reduced-motion:reduce)')
const narrow = matchMedia('(max-width:1080px)')
const inquiryList = ChiaCatalog.createList(true)
const selection = inquiryList.ids

mast.dataset.v = 'briefing'
function menu(id,open){
  const mobile=id==='mobile'
  const button=mobile?$('#hamburger'):$('#browse')
  $('#'+id).hidden=!open
  button?.setAttribute('aria-expanded',open)
  mast.classList.toggle(id+'-open',open)
  if(mobile){
    button.setAttribute('aria-label',open ? ui('關閉選單', 'Close menu') : ui('開啟選單', 'Open menu'))
    button.innerHTML=icon(open?'x':'menu-2')
    drawIcons(button)
  }
}
function closeMenus(){
  for(const key of ['mobile','mega']) if(!$('#'+key).hidden)menu(key,false)
  hoverOpen=false
}
let hoverOpen=false
const browseButton = $('#browse')
if (browseButton) {
  browseButton.onpointerenter=e=>{
    if(e.pointerType==='mouse'&&$('#mega').hidden){menu('mega',true);hoverOpen=true}
  }
  browseButton.onclick=()=>{
    if(!hoverOpen)menu('mega',$('#mega').hidden)
    hoverOpen=false
  }
}
mast.onpointerleave=()=>{hoverOpen=false;if(!$('#mega').contains(document.activeElement))menu('mega',false)}
$('#hamburger').onclick=()=>menu('mobile',$('#mobile').hidden)
narrow.addEventListener('change',closeMenus)
document.addEventListener('focusin',e=>{
  if(!mast.contains(e.target)) closeMenus()
  else if(!e.target.closest('#mega,#browse'))menu('mega',false)
})
document.addEventListener('keydown',e=>{
  if(e.key!=='Escape'||dialog.open)return
  if(!$('#mobile').hidden)$('#hamburger').focus()
  else if(!$('#mega').hidden)browseButton?.focus()
  closeMenus()
})

window.mountBriefing($('#hero'), {motion, mast, dialog})

function popup(title, body) {
  closeMenus()
  $('#dialogTitle').textContent = title
  $('#content').innerHTML = body
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
}
$('#close').onclick = () => dialog.close()
dialog.onclick = event => { if (event.target === dialog) dialog.close() }

const listLabel = ui('詢價清單', 'Inquiry list')
const {search,line,update:updateList} = ChiaCatalog.headerTools(inquiryList,{
  popup,closeMenus,openList:list,changed:()=>updateList()
})
function list() {
  const note = selection.size
    ? ui('選好的品項會一起帶入聯絡表單。', 'Your selections will appear on the contact form.')
    : ui('詢價清單中還沒有產品。', 'Your inquiry list is empty.')
  const warning = inquiryList.unavailable.size
    ? '<p>' + ui('部分品項無法核對，請切回原語言確認或重新選擇。', 'Some products could not be verified. Switch back to the original language or select them again.') + '</p>'
    : ''
  const action = (selection.size || warning) && ChiaWP.urls.inquiry
    ? '<a class="more" href="' + ChiaCatalog.text(ChiaWP.urls.inquiry) + '">' + ui('填寫詢價單', 'Inquiry form') + ' →</a>'
    : '<a class="more" href="' + ChiaCatalog.text(ChiaWP.urls.catalog) + '">' + ui('前往全部品項', 'View all products') + ' →</a>'
  popup(listLabel,
    '<p>' + note + '</p>' + warning + '<div class="results"></div><div class="options"><button data-search>' +
    ui('搜尋品項', 'Search products') + '</button><button id="copyList">' + ui('複製清單', 'Copy list') +
    '</button><button id="clearList">' + ui('清空清單', 'Clear list') + '</button></div>' +
    '<textarea hidden readonly aria-label="' + ui('詢價內容', 'Inquiry details') + '"></textarea>' +
    '<p role="status" id="notice"></p>' + action)
  $('dialog .results').replaceChildren(...[...selection].map(id => line(id, true)))
  $('#clearList').hidden = !selection.size && !inquiryList.unavailable.size
  $('#clearList').onclick = () => {
    if (!window.confirm(ui('確定要清空詢價清單嗎？', 'Clear your inquiry list?'))) return
    inquiryList.clear()
    updateList()
    list()
  }
  $('#copyList').hidden = !selection.size
  $('#copyList').onclick = async () => {
    const text = [...selection].map(id => ChiaCatalog.copyLine(ChiaCatalog.items[id])).join('\n')
    const notice = $('#notice')
    const box = $('dialog textarea')
    try {
      await navigator.clipboard.writeText(text)
      notice.textContent = ui('已複製清單。', 'List copied.')
    } catch {
      box.hidden = false
      box.value = text
      box.select()
      notice.textContent = ui('已選取清單，請使用裝置的複製功能。', 'The list is selected. Use your device’s Copy command.')
    }
  }
  $('dialog [data-search]').focus({preventScroll:true})
}

document.addEventListener('click', event => {
  const el = event.target.closest('a,button')
  if (!event.composedPath().includes(mast) || el?.matches('a')) closeMenus()
  if (!el) return
  if (el.hasAttribute('data-search')) return search()
  if (el.hasAttribute('data-list')) return list()
  if (!el.matches('a') || el.origin !== location.origin) return

  // Keep a link fallback for new tabs, embedded previews and disabled storage.
  // Each modified click transfers the current list. Do not leave an old
  // selection on a persistent link after the browser opens another tab.
  if (!el.hash || el.hash.startsWith('#clq=') || el.pathname !== location.pathname) {
    const original = el.getAttribute('href')
    const target = new URL(el.href)
    const transfer = !inquiryList.save() || el.target === '_blank' || event.ctrlKey || event.metaKey || event.shiftKey
    inquiryList.transfer(target, transfer)
    if (el.href !== target.href) {
      el.href = target.href
      setTimeout(() => { if (el.href === target.href) el.setAttribute('href', original) }, 0)
    }
  } else if (el.pathname === location.pathname && el.target !== '_blank' && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    const index = blocks.indexOf(document.getElementById(el.hash.slice(1)))
    if (index < 0 && el.hash !== '#top') return
    event.preventDefault()
    moveTo(Math.max(index, 1), motion.matches ? 'instant' : 'smooth')
    if (el.matches('.skip')) {
      blocks[index].tabIndex = -1
      blocks[index].focus({preventScroll:true})
    }
  }
})

function moveTo(index, behavior = 'instant') {
  closeMenus()
  const height = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--offset'))
  const top = index < 2 ? 0 : blocks[index].getBoundingClientRect().top + scrollY - height
  window.scrollTo({top, behavior})
}
function track() {
  document.body.classList.toggle('scrolled', scrollY > 45)
}
window.addEventListener('pageshow', event => {
  if (!event.persisted || window !== parent) return
  inquiryList.restore()
  updateList()
  if (dialog.open) {
    if ($('#copyList')) list()
    else if ($('#hits')) search()
  }
})
drawIcons()
track()
updateList()
window.addEventListener('scroll', track, {passive:true})
window.addEventListener('resize', track)
