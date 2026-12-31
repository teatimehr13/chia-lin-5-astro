import {createElement as h} from 'react'
import {englishName,footerText,platforms,socialLink} from '../site/settings.mjs'
import {intro} from '../site/metadata.ts'
import './settings.css'

const images = {logo:'/mix/common/identity.png',favicon:'/mix/favicon.ico',share_image:'/mix/share.jpg'}
const defaults = {title_en:englishName,intro_en:intro(true),intro_zh:intro(false),footer_zh:footerText(false,true),footer_en:footerText(true,true)}
const node = (tag,text,props) => Object.assign(document.createElement(tag),{textContent:text},props)
const button = (text,onclick) => node('button',text,{type:'button',onclick})
function picture(key,value) {
  const storage = value?.meta?.storageKey || value?.storageKey
  const path = storage ? '/_emdash/api/media/file/'+storage : value?.url || value?.src
  if (path) {
    try {
      const url = new URL(path,location.href)
      if (url.origin===location.origin && url.pathname.startsWith('/_emdash/api/media/file/')) return url.href
    } catch {}
  }
  return images[key]
}
function thumbnail(key,src,alt='') {
  const img=node('img','',{alt})
  if (key==='favicon') img.onerror=()=>{img.onerror=null;img.src='/mix/apple-touch-icon.png'}
  img.src=src
  return img
}
function previewItem(item) {
  const url=item.customUrl ?? item.url
  if (url==='#area') return false
  if (typeof url!=='string') return true
  const path=new URL(url,location.origin)
  return path.origin!==location.origin || !/^\/(?:en\/)?privacy(?:-policy)?\/?$/.test(path.pathname)
}
export function FooterMenu({id,value,onChange}) {
  return h('div',{className:'cl-setting'},h('label',{htmlFor:id},'頁尾選單'),
    h('select',{id,value:value||'off',onChange:e=>onChange(e.target.value)},
      ...[['dedicated','獨立頁尾選單'],['header','沿用主選單'],['off','不顯示選單']].map(([value,text])=>h('option',{key:value,value},text))),
    h('a',{href:'/_emdash/admin/menus',target:'_blank',rel:'noopener noreferrer'},'管理選單'),
    value==='dedicated' && h('p',null,'請在「選單」建立 footer-zh 與 footer-en。'))
}
export function Social({value,onChange}) {
  const rows=value || []
  if (!Array.isArray(rows)) return h('p',{role:'alert'},'社群連結格式有誤，請先核對原稿。')
  const update=(i,key,text)=>onChange(rows.map((v,n)=>i===n?{...v,[key]:text}:v))
  return h('div',{className:'cl-setting'},h('strong',null,'社群連結'),
    rows.map((row,i)=>h('div',{key:i},
      h('select',{'aria-label':'社群平台 '+(i+1),value:row.platform,onChange:e=>update(i,'platform',e.target.value)},
        platforms.map(k=>h('option',{key:k},k))),
      h('input',{type:'url','aria-label':'社群網址 '+(i+1),value:row.url,placeholder:'https://',onChange:e=>update(i,'url',e.target.value)}),
      h('button',{type:'button',onClick:()=>onChange(rows.filter((_,n)=>n!==i))},'移除'),
      row.url&&!socialLink(row)&&h('p',{role:'alert'},'請填入有效的 https:// 或 http:// 網址。'))),
    h('button',{type:'button',onClick:()=>onChange([...rows,{platform:platforms[rows.length%platforms.length],url:''}])},'新增社群連結'))
}

function preview(data,footer) {
  const modal = node('dialog','',{ariaLabel:'預覽效果'})
  modal.dataset.clPreview = ''
  const body = node('section','')
  modal.append(button('中文',()=>show('zh')),button('English',()=>show('en')),button('關閉',()=>modal.close()),body)
  modal.onclose=()=>modal.remove()
  document.body.append(modal)
  async function show(lang) {
    const value = k=>data[k+'_'+lang]?.trim()||defaults[k+'_'+lang]||''
    const company=value('title')
    const image=k=>thumbnail(k,picture(k,data[k]))
    const en=lang==='en'
    body.replaceChildren()
    if (!footer) {
      const tab = node('div','')
      tab.append(image('favicon'),company)
      body.append(node('h3','瀏覽器分頁'),tab,node('h3','分享連結'),image('share_image'),node('b',company),node('p',value('intro')))
    }
    const nav=node('p','')
    body.append(node('h3','首頁頁尾'),image('logo'),node('p',en?data.address_en:data.address),
      node('p',[data.phone,data.email].join('　')),nav,node('p',value('footer')),node('p',data.copyright||''),
      node('p',(data.social||[]).filter(socialLink).map(r=>r.platform).join('　')))
    const privacy=en?'Privacy Policy':'隱私權政策'
    nav.textContent=privacy
    if (['header','dedicated'].includes(data.footer_menu)) {
      const name=(data.footer_menu==='header'?'header-':'footer-')+lang
      try {
        const res=await fetch('/_emdash/api/menus/'+name,{headers:{'X-EmDash-Request':'1'}})
        const items=(await res.json()).data.items
        nav.textContent=[...new Set([...items.sort((a,b)=>a.sortOrder-b.sortOrder)
          .filter(previewItem).map(item=>item.label),privacy])].join('　')
      } catch { nav.textContent=name+' 尚未建立或無法讀取　'+privacy }
    }
  }
  show('zh')
  modal.showModal()
}

export function mountSettings(owner,fields) {
  const actions=node('div','')
  actions.className='cl-setting'
  const note=node('span','',{role:'status'})
  const ensureDefaults=()=>{
    for (const [key,text] of Object.entries(defaults)) {
      const input=fields.querySelector('[data-editorial-field="'+key+'"] :is(input,textarea)')
      if (input && input.placeholder!==text) input.placeholder=text
    }
  }
  const observer = new MutationObserver(ensureDefaults)
  observer.observe(fields,{childList:true,subtree:true,attributes:true,attributeFilter:['placeholder']})
  ensureDefaults()
  const keys=[...fields.querySelectorAll('[data-editorial-field]')].map(el=>el.dataset.editorialField)
    .filter(key=>!['fax','navigation'].includes(key))
  const added=[actions]
  const reset=names=>{
    const snapshot=owner.draft?.get()
    if (!snapshot || !owner.initial || snapshot.readOnly) {note.textContent='請等待編輯器就緒。';return}
    const result=owner.draft.patch(names.map(field=>({op:'set',field,value:owner.initial[field]??(field in images?null:field==='social'?[]:'')})),
      {expectedRevision:snapshot.revision})
    note.textContent=result.ok?'已還原編輯中的值':'無法還原，請核對目前的草稿。'
  }
  actions.append(button('預覽效果',()=>{
    const snapshot=owner.draft?.get()
    if (snapshot) preview(snapshot.fields,owner.tabs.selected()==='footer')
    else note.textContent='請等待編輯器就緒。'
  }),button('重設',()=>reset(keys)),note)
  fields.before(actions)
  for (const [key,path] of Object.entries(images)) {
    const row=fields.querySelector('[data-editorial-field="'+key+'"]')
    if (!row) continue
    const box=node('div','')
    box.className='cl-setting'
    box.append(thumbnail(key,path,'預設圖片'),button('還原',()=>reset([key])))
    row.append(box)
    added.push(box)
  }
  return ()=>{observer.disconnect();added.forEach(n=>n.remove())}
}
