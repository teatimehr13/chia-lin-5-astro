import {createElement as h,useState} from 'react'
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
// Show inherited text as editable content without persisting an override on
// mount. An explicitly cleared control stays empty until the user leaves it.
export function SettingText({id,label,value,onChange,required,disabled}) {
  const key=id.slice('field-'.length)
  const fallback=defaults[key] ?? ''
  const [clearing,setClearing]=useState(false)
  const address=key==='address' || key==='address_en'
  return h('div',{className:'cl-setting-text'},
    h('label',{htmlFor:id},label),
    h(key==='title_en'?'input':'textarea',{
      id,required,disabled,dir:'auto',rows:address?2:4,
      value:value || (clearing?'':fallback),
      onChange:event=>{
        const text=event.target.value
        setClearing(text==='')
        onChange(text)
      },
      onBlur:()=>setClearing(false)
    }))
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
    value==='dedicated' && h('p',null,'請在「選單」建立頁尾選單，並填寫中英文名稱。'))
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

async function preview(data,footer,signal) {
  const modal = node('dialog','',{ariaLabel:'預覽效果'})
  modal.dataset.clPreview = ''
  let revision=0
  const header=node('header','')
  const zh=button('中文',()=>show('zh')),english=button('English',()=>show('en'))
  header.append(zh,english,button('關閉',()=>modal.close()))
  modal.onclose=()=>{revision++;modal.remove()}
  async function show(lang) {
    // Build the next language off-screen so the preview never contains a
    // half-loaded menu. Ignore older responses after a switch or close.
    const current=++revision
    const body=node('section','')
    const value = k=>data[k+'_'+lang]?.trim()||defaults[k+'_'+lang]||''
    const company=value('title')
    const image=k=>thumbnail(k,picture(k,data[k]))
    const en=lang==='en'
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
        const res=await fetch('/_emdash/api/menus/'+name,{signal:AbortSignal.any([signal,AbortSignal.timeout(10000)]),headers:{'X-EmDash-Request':'1'}})
        const items=(await res.json()).data.items
        nav.textContent=[...new Set([...items.sort((a,b)=>a.sortOrder-b.sortOrder)
          .filter(previewItem).map(item=>item.label),privacy])].join('　')
      } catch { nav.textContent=(data.footer_menu==='header'?'主選單':'頁尾選單')+'尚未建立或無法讀取　'+privacy }
    }
    await Promise.all([...body.querySelectorAll('img')].map(img=>img.decode().catch(()=>{})))
    if (signal.aborted || current!==revision) return
    zh.setAttribute('aria-pressed',String(!en))
    english.setAttribute('aria-pressed',String(en))
    modal.replaceChildren(header,body)
  }
  await show('zh')
  if (signal.aborted) return
  document.body.append(modal)
  signal.addEventListener('abort',()=>modal.remove(),{once:true})
  modal.showModal()
}

export function mountSettings(owner,fields) {
  const actions=node('div','')
  actions.className='cl-setting'
  const note=node('span','',{role:'status'})
  const keys=[...fields.querySelectorAll('[data-editorial-field]')].map(el=>el.dataset.editorialField)
    .filter(key=>!['fax','navigation'].includes(key))
  const reset=names=>{
    const snapshot=owner.draft?.get()
    if (!snapshot || !owner.initial || snapshot.readOnly) {note.textContent='請等待編輯器就緒。';return}
    const result=owner.draft.patch(names.map(field=>({op:'set',field,value:owner.initial[field]??(field in images?null:field==='social'?[]:'')})),
      {expectedRevision:snapshot.revision})
    note.textContent=result.ok?'已還原編輯中的值':'無法還原，請核對目前的草稿。'
  }
  let previewRequest
  const openPreview=button('預覽效果',async()=>{
    const snapshot=owner.draft?.get()
    if (!snapshot) {note.textContent='請等待編輯器就緒。';return}
    previewRequest?.abort()
    previewRequest=new AbortController()
    openPreview.disabled=true
    try {await preview(snapshot.fields,owner.tabs.selected()==='footer',previewRequest.signal)}
    finally {openPreview.disabled=false}
  })
  actions.append(openPreview,button('重設',()=>reset(keys)),note)
  fields.before(actions)
  // Reuse the native media button and picker. Only decorate its empty state.
  const syncImages=()=>{
    const current=owner.draft?.get()?.fields
    for (const [key,path] of Object.entries(images)) {
      const row=fields.querySelector('[data-editorial-field="'+key+'"]')
      if (!row) continue
      const pick=row.querySelector('#field-'+key+' > button')
      if (pick && !pick.querySelector('img')) {
        const img=thumbnail(key,path,'沿用核定圖')
        img.dataset.clDefaultImage=key
        pick.prepend(img)
      }
      const changed=owner.initial && current && (current[key]?.id??null)!==(owner.initial[key]?.id??null)
      const undo=row.querySelector('[data-cl-restore]')
      if (changed && !undo) {
        const restore=button('還原',()=>reset([key]))
        restore.dataset.clRestore=key
        row.append(restore)
      } else if (!changed) undo?.remove()
    }
  }
  const observer=new MutationObserver(syncImages)
  observer.observe(fields,{childList:true,subtree:true})
  syncImages()
  return ()=>{
    previewRequest?.abort()
    observer.disconnect()
    fields.querySelectorAll('[data-cl-default-image],[data-cl-restore]').forEach(n=>n.remove())
    actions.remove()
  }
}
