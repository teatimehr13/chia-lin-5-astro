import {serviceIcon} from '../site/service-art'
import approved from '../../cms/site-copy.json'
import './page.css'

const scenes = new Map(approved.scenes)
const label = (el,value) => { if (el.textContent!==value) el.textContent=value }
const make = (tag,cls) => Object.assign(document.createElement(tag),{className:cls})
const translated = key => key.match(/_(zh|en)$/)?.[1]
const caption = (row,name) => {
  // Native repeaters use a text node, ordinary fields wrap that text in
  // one more span. Keep the sibling optional/required marker intact.
  const lead=row.querySelector('label > span')?.firstChild
  const text=lead?.nodeType===Node.TEXT_NODE ? lead : lead?.firstChild
  if (text?.nodeType!==Node.TEXT_NODE || !/^(中文|英文)｜/.test(text.data)) return
  const next=name || text.data.replace(/^(中文|英文)｜/,'')
  if (next!==text.data) text.data=next
}

function contactLines(parent) {
  const box=make('div','cl-contact')
  parent.append(box)
  return box
}
function contact(box,data,lang,hq) {
  const address=lang==='en' ? data?.address_en : data?.address
  const lines=hq ? [['總部地址',address]] : [['電話',data?.phone],['公開信箱',data?.email],['地址',address]]
  const key=JSON.stringify([lines,data===undefined])
  if (box.dataset.content===key) return
  box.dataset.content=key
  box.replaceChildren()
  for(const [title,value] of lines){
    const line=make('div','cl-pair')
    const name=make('span','')
    const detail=make('span','')
    label(name,title)
    label(detail,data===undefined?'載入中…':data===null?'無法讀取網站設定':value||'未填寫')
    line.append(name,detail)
    box.append(line)
  }
  const note=make('p','')
  label(note,'取自「網站設定 → 聯絡資訊」')
  box.append(note)
}

function imageSrc(image) {
  const key=image?.meta?.storageKey || image?.storageKey
  const path=key ? '/_emdash/api/media/file/'+key : image?.url||image?.src
  if (!path) return ''
  try {
    const u=new URL(path,location.href)
    if(u.origin===location.origin && u.pathname.startsWith('/_emdash/api/media/file/')) return u.href
  } catch {}
  return ''
}
function portrait(control,desktop,scene) {
  const button=control?.querySelector(':scope > button')
  if(!button) return
  const old=button.querySelector('.cl-portrait')
  if(!desktop){old?.remove();return}
  if(old?.dataset.src===desktop && old.dataset.scene===scene)return
  old?.remove()
  const preview=make('span','cl-portrait')
  const img=make('img','')
  const name=make('span','')
  preview.dataset.src=desktop
  preview.dataset.scene=scene
  img.src=desktop
  img.alt=''
  label(name,'沿用桌機圖')
  preview.append(img,name)
  button.prepend(preview)
}

// Keep the native item, its drag handle and editor mounted. EmDash removes
// collapsed controls, so derive the caption from the draft where available.
function decorate(header,kind,record,i,lang) {
  const title=header.querySelector(':scope > span')
  if(!title)return
  let box=header.querySelector('.cl-caption')
  if(!box){
    box=make('span','cl-caption')
    title.after(box)
  }
  const text=kind==='slides' ? scenes.get(record.scene)||'輪播圖片'
    : kind==='services' ? record['title_'+lang]||record.title_zh
    : record['name_'+lang]||record.name_zh
  const key=JSON.stringify([i,text,record.art,record.region,record.desktop?.id,record.mobile?.id,record.scene,record.desktop?.url,record.mobile?.url])
  if(box.dataset.key===key)return
  box.dataset.key=key
  box.replaceChildren()
  if(kind==='services'){
    const icon=make('span','cl-service')
    // serviceIcon only returns static paths indexed by a fixed list.
    icon.innerHTML=serviceIcon(record.art)
    box.append(icon)
  }else if(kind==='slides'){
    const num=make('span','cl-index')
    label(num,String(i+1).padStart(2,'0'))
    box.append(num)
    for(const k of ['desktop','mobile']){
      const src=imageSrc(record[k])
      if(!src)continue
      const img=make('img','cl-'+k)
      img.src=src
      img.alt=''
      box.append(img)
    }
  }else{
    const area=make('span','cl-index')
    label(area,record.region||'')
    box.append(area)
  }
  const name=make('span','cl-item-title')
  label(name,text||title.textContent)
  box.append(name)
}

export function mountPage(owner,fields,nav,refresh) {
  const home=owner.collection==='homepages'
  const controller=new AbortController()
  const {signal}=controller
  const tool=make('div','cl-language')
  tool.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4.3" ry="10"/><path d="M2 12h20"/></svg><select aria-label="編輯語言"><option value="zh">繁體中文</option><option value="en">English</option></select>'
  const select=tool.querySelector('select')
  select.value=owner.lang||'zh'
  const info=owner.collection==='site_pages' ? contactLines(fields.parentElement) : null
  const row=name=>fields.querySelector('[data-editorial-field="'+name+'"]')
  const lists=new Map(home ? ['slides','services','regions'].map(k=>[k,row(k)]) : [])
  let section,frame,settings,opened=false,requested,assigning=false
  const cached=new WeakMap()
  const queue=()=>{if(!frame&&!signal.aborted)frame=requestAnimationFrame(()=>{frame=0;sync(section)})}
  const change=()=>{
    owner.lang=select.value
    owner.form.dataset.clLang=select.value
    owner.form.dispatchEvent(new Event('cl-language'))
    refresh()
  }
  select.onchange=change
  fields.addEventListener('input',queue,{signal})
  fields.addEventListener('change',queue,{signal})
  if (info || home) fetch('/_emdash/api/content/site_settings/global?locale=zh-TW',{headers:{'X-EmDash-Request':'1'},signal,cache:'no-store'})
    .then(r=>r.ok?r.json():null).then(res=>{
      const item=res?.data?.item
      settings=item?.liveData || (item?.status==='published'&&!item.draftRevisionId?item.data:null)
    }).catch(()=>{settings=null}).finally(queue)

  function sync(key){
    if(!key||signal.aborted)return
    section=key
    if(!tool.isConnected)nav.after(tool)
    const lang=select.value
    owner.form.dataset.clLang=lang
    for(const child of fields.children){
      const field=child.dataset.editorialField
      if(!field || !translated(field))continue
      child.toggleAttribute('data-cl-off',translated(field)!==lang || (home&&field==='title_zh'))
      caption(child,field.startsWith('privacy_body_')?'政策內文':undefined)
    }
    if(info){info.hidden=key!=='basic';contact(info,settings,lang,false)}
    const list=lists.get(key)
    if(!list)return
    const snapshot=owner.draft?.get()
    const entries=snapshot?.fields?.[key]
    const handles=[...list.querySelectorAll('svg.cursor-grab')]
    if(key==='slides' && !assigning && entries?.length===handles.length && !snapshot.readOnly){
      const missing=entries.findIndex(r=>!r.scene)
      const available=[...scenes.keys()].find(name=>!entries.some(r=>r.scene===name))
      if(missing>=0&&available){
        assigning=true
        const next=entries.map((r,i)=>i===missing?{...r,scene:available}:r)
        const result=owner.draft.patch([{op:'set',field:'slides',value:next}],{expectedRevision:snapshot.revision})
        assigning=false
        if(result.ok){queue();return}
      }
    }
    const collapse=key==='slides'&&!opened&&!requested?.startsWith('slides.')
    if(key==='slides'&&handles.length)opened=true
    handles.forEach((handle,i)=>{
      const header=handle.parentElement,body=header.nextElementSibling
      const record={...(cached.get(header)||{}),...entries?.[i]}
      header.dataset.clItem=key
      header.toggleAttribute('data-last-slide',key==='slides'&&handles.length===1)
      if(body){
        for(const el of body.children){
          const input=el.querySelector('input[id^="field-"], textarea[id^="field-"]')
          const field=(input?.id||el.id).split('.')[2]
          if(!field)continue
          if(input)record[field]=input.value
          const locale=translated(field)
          const hidden=locale ? locale!==lang || field.startsWith('short_') ||
            (record.region==='北部' && field.startsWith('description_'))
            : ['region','art'].includes(field) || (field==='scene'&&!!record.scene)
          el.toggleAttribute('data-cl-off',hidden)
          if(locale)caption(el,field.startsWith('city_')?'地圖標籤':field.startsWith('description_')?'據點說明':undefined)
          if(field==='desktop'||field==='mobile'){
            const src=el.querySelector(':scope > div img')?.src
            if(src) record[field]={url:src}
            else if(el.querySelector(':scope > button'))record[field]=null
          }
        }
        if(key==='slides'){
          const phone=body.querySelector('[id$=".mobile"]')
          portrait(phone,imageSrc(record.desktop),record.scene)
        }
        if(record.region==='北部')contact(body.querySelector('.cl-contact')||contactLines(body),settings,lang,true)
      }
      cached.set(header,record)
      decorate(header,key,record,i,lang)
      if(collapse&&body)header.click()
    })
    if(requested?.startsWith(key+'.')){
      const header=handles[Number(requested.split('.')[1])]?.parentElement
      if(header&&!header.nextElementSibling){header.click();queue()}
    }
    requested=null
  }
  return {sync,queue,
    reveal(field){
      if(!field)return
      requested=field
      const lang=translated(field)
      if(lang && select.value!==lang){
        select.value=owner.lang=lang
        owner.form.dataset.clLang=lang
        owner.form.dispatchEvent(new Event('cl-language'))
      }
    },
    dispose(){
      controller.abort()
      cancelAnimationFrame(frame)
      delete owner.form.dataset.clLang
      tool.remove()
      info?.remove()
      fields.querySelectorAll('.cl-caption,.cl-contact,.cl-portrait').forEach(n=>n.remove())
      fields.querySelectorAll('[data-cl-off]').forEach(n=>n.removeAttribute('data-cl-off'))
    }
  }
}
