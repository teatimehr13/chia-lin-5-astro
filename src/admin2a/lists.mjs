import {contentRows} from './options.mjs'
import {categoryAdmin, categoryDialog} from './category-dialog.mjs'
import {lineage} from '../sorting/rank.ts'
import './lists.css'

const node = (tag,text,props) => Object.assign(document.createElement(tag),{textContent:text},props)
const normalize = s => s.normalize('NFKC').trim().toLowerCase()

function medicineList(toolbar,canEdit) {
  const host = node('section','')
  host.dataset.clTree = ''
  const bar = toolbar.parentElement
  host.setAttribute('aria-label','藥品分類階層')
  bar.after(host)
  const query = node('input','',{type:'search',placeholder:'搜尋中英文名稱',ariaLabel:'搜尋中英文名稱'})
  const parent = node('select','',{ariaLabel:'篩選上層分類'})
  toolbar.prepend(query,parent)
  const folded = new Set()
  let rows = [], parents, paths, request, action='查看'
  function render() {
    const filter = parent.value, search = normalize(query.value)
    const include = new Set()
    for (const row of rows) {
      const chain = paths.get(row)
      if (filter === 'top' ? chain.length > 1 : filter && !chain.some(r => r.group === filter)) continue
      if (search && !normalize([row.title_zh,row.title_en].join(' ')).includes(search)) continue
      chain.forEach(r => include.add(r))
    }
    const table = node('table','')
    const header = table.createTHead().insertRow()
    for (const title of ['中文名稱','英文名稱','商品數',action]) header.append(node('th',title))
    const toggle = node('button',folded.size ? '全部展開' : '全部收合',{type:'button',onclick(){
      if (folded.size) folded.clear()
      else parents.forEach(r => folded.add(r))
      render()
      host.querySelector('th button')?.focus({preventScroll:true})
    }})
    header.cells[0].append(toggle)
    const body = table.createTBody()
    for (const row of rows) {
      const ancestors = paths.get(row).slice(1)
      if (!include.has(row) || ancestors.some(r=>folded.has(r))) continue
      const tr = body.insertRow()
      const title = row.title_zh || row.slug || '未命名'
      const name = node('div','')
      name.style.paddingInlineStart = ancestors.length * 1.4 + 'rem'
      if (!ancestors.length) name.style.fontWeight = '600'
      tr.insertCell().append(name)
      if (parents.has(row)) {
        const closed = folded.has(row)
        const arrow = node('button','',{type:'button', ariaLabel:(closed?'展開':'收合')+title,
          ariaExpanded:String(!closed),onclick(){
            if (closed) folded.delete(row)
            else folded.add(row)
            render()
            document.getElementById(arrow.id)?.focus({preventScroll:true})
          },id:'cl-fold-'+row.id})
        arrow.className='cl-fold'
        name.append(arrow)
      } else name.append(node('span',''))
      const href = '/_emdash/admin/content/product_categories/'+row.id+'?locale=zh-TW'
      name.append(node('a',title,{href}))
      if (row.draft) name.append(node('small','草稿'))
      tr.insertCell().textContent = row.title_en || '—'
      tr.insertCell().textContent = row.count
      tr.insertCell().append(node('a',action,{href,ariaLabel:action+title}))
    }
    host.replaceChildren(table)
    if (!body.rows.length) host.append(node('p','沒有符合的分類',{role:'status'}))
  }
  query.oninput = parent.onchange = () => { folded.clear(); render() }
  async function refresh(){
    request?.abort()
    request = new AbortController()
    const {signal} = request
    try {
      const [categories,products,admin] = await Promise.all([
        contentRows('product_categories',signal,true),contentRows('products',signal,true),canEdit
      ])
      if (signal.aborted) return
      action=admin?'編輯':'查看'
      const index = new Map(categories.map(r=>[r.group,r]))
      const previous = new Set([...folded].map(r=>r.id))
      folded.clear()
      paths = new Map(categories.map(r=>[r,lineage(r, x=>index.get(x.parent?.[0]))]))
      const children = new Map()
      for (const row of categories) {
        const key = paths.get(row)[1]
        if (!children.has(key)) children.set(key,[])
        children.get(key).push(row)
        if (previous.has(row.id)) folded.add(row)
        row.count = products.filter(p=>p.categories?.includes(row.group)).length
      }
      parents = new Set([...children.keys()].filter(Boolean))
      const ordered = new Set()
      function visit(row){
        if (ordered.has(row)) return
        ordered.add(row)
        children.get(row)?.forEach(visit)
      }
      children.get(undefined)?.forEach(visit)
      categories.forEach(visit)
      rows = [...ordered]
      const selected = parent.value
      parent.replaceChildren(new Option('所有分類',''),new Option('僅主分類','top'))
      for (const row of rows) if (parents.has(row)) parent.add(new Option([...paths.get(row)].reverse().map(r=>r.title_zh).join(' › '),row.group))
      parent.value = selected
      render()
    } catch {
      if (!signal.aborted) host.replaceChildren(node('button','分類讀取失敗，重新載入',{onclick:refresh}))
    }
  }
  refresh()
  return {refresh,dispose(){request.abort(); host.remove(); parent.remove(); query.remove()}}
}

// A flat list uses the published menu order and the same CMS record IDs as
// the article selector. A deleted term is recoverable via EmDash's Trash tab.
function topicList(toolbar,canEdit) {
  const host=node('section','',{ariaLabel:'消息分類'})
  host.dataset.clTree='topics'
  toolbar.parentElement.after(host)
  const popup=node('div','',{popover:'auto'})
  popup.dataset.clTopicActions=''
  const edit=node('button','編輯',{type:'button'})
  const remove=node('button','刪除',{type:'button'})
  popup.append(edit,remove)
  host.append(popup)
  function menu(trigger,id) {
    if (popup.matches(':popover-open')) return popup.hidePopover()
    for (const action of [edit,remove]) {
      action.onclick=()=>{
        popup.hidePopover()
        trigger.focus({preventScroll:true})
        dialog.open(id,trigger,action===remove)
      }
    }
    popup.showPopover()
    const rect=trigger.getBoundingClientRect()
    popup.style.left=Math.max(6,rect.right-popup.offsetWidth)+'px'
    popup.style.top=(rect.bottom+popup.offsetHeight+6<innerHeight ? rect.bottom : rect.top-popup.offsetHeight)+'px'
    edit.focus({preventScroll:true})
  }
  let request
  const dialog=categoryDialog('news_categories',refresh)
  async function refresh() {
    request?.abort()
    request=new AbortController()
    const {signal}=request
    try {
      const [rows,admin]=await Promise.all([contentRows('news_categories',signal,true),canEdit])
      if(signal.aborted)return
      const table=node('table','')
      const header=table.createTHead().insertRow()
      header.append(node('th','名稱'))
      if(admin)header.append(node('th','操作'))
      const body=table.createTBody()
      for (const row of rows) {
        const tr=body.insertRow()
        const title=row.title_zh || row.slug || '未命名'
        const cell=tr.insertCell()
        cell.append(node('a',title,{href:'/_emdash/admin/content/news_categories/'+row.id+'?locale=zh-TW'}))
        if(row.draft)cell.append(node('small','草稿'))
        cell.append(node('bdi','/'+row.slug))
        if(!admin)continue
        const trigger=node('button','⋯',{type:'button',ariaLabel:title+'操作',onclick:()=>menu(trigger,row.id)})
        tr.insertCell().append(trigger)
      }
      host.replaceChildren(table,popup)
      if(!rows.length)host.append(node('p','尚無消息分類',{role:'status'}))
    }catch{
      if(!signal.aborted)host.replaceChildren(node('button','分類讀取失敗，重新載入',{onclick:refresh}))
    }
  }
  refresh()
  return {refresh,dialog,dispose(){request.abort();host.remove()}}
}

function categoryControls(toolbar,name,startSorting) {
  const main=toolbar.closest('main')
  const events=new AbortController()
  const {signal}=events
  const path='/_emdash/admin/content/'+name+'/'
  const medicine=name==='product_categories'
  const canEdit=categoryAdmin(signal).catch(()=>false)
  const list=medicine ? medicineList(toolbar,canEdit) : topicList(toolbar,canEdit)
  const dialog=list.dialog ?? categoryDialog(name,list.refresh)
  const original=main.querySelector('a[href^="'+path+'new"]')
  const add=node('button',medicine?'＋ 新增藥品分類':'＋ 新增消息分類',{
    type:'button',className:original?.className || '',onclick:()=>dialog.open(null,add)
  })
  const order=node('button','管理排序',{id:'chia-order',type:'button',onclick:()=>startSorting(order)})
  canEdit.then(allowed=>{
    if(signal.aborted || !allowed)return
    original?.after(add)
    if(medicine)toolbar.append(order)
  })
  main.addEventListener('click',event=>{
    const link=event.target.closest?.('[data-cl-tree] a')
    if(!link || !link.pathname.startsWith(path) || event.button!==0 ||
      event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return
    event.preventDefault()
    dialog.open(link.pathname.slice(path.length),link)
  },{signal})
  return {toolbar,refresh:list.refresh,dispose(){
    events.abort()
    dialog.dispose()
    list.dispose()
    add.remove()
    order.remove()
    delete toolbar.dataset.clList
  }}
}

// Keep the native list and editor back links. Use the mounted EmDash router
// so the normal unsaved-change blocker runs and the sidebar stays mounted.
export function settingsShortcut(collection='site_settings',slug='global') {
  const path='/_emdash/admin/content/'+collection
  let request
  async function open(replace) {
    const router=window.__TSR_ROUTER__
    if (!router?.navigate || (request && !replace)) return
    request?.abort()
    const from=location.href
    const ctrl=request=new AbortController()
    let id
    try {
      const response=await fetch('/_emdash/api/content/'+collection+'/'+slug+'?locale=zh-TW',
        {headers:{'X-EmDash-Request':'1'},cache:'no-store',signal:ctrl.signal})
      if (response.ok) id=(await response.json()).data?.item?.id
    } catch {
      // Leave lookup failures to the permission-aware native list.
    } finally { if (request===ctrl) request=undefined }
    if (ctrl.signal.aborted || location.href!==from) return
    if (!/^[a-z0-9]{26}$/i.test(id)) return router.navigate({to:'/content/'+collection,replace})
    return router.navigate({to:'/content/$collection/$id',params:{collection,id},search:{locale:'zh-TW'},replace})
  }
  function click(event) {
    if (!event.target.closest?.('.emdash-sidebar a[href="'+path+'"]') ||
        !window.__TSR_ROUTER__?.navigate || event.defaultPrevented || event.button!==0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    event.stopPropagation()
    const menu=event.target.closest('.emdash-sidebar[data-mobile=true][data-state=expanded]')
    menu?.querySelector('button[data-sidebar=trigger]')?.click()
    // Clicking again must not reset the tab, re-fetch, or add history.
    if (location.pathname.startsWith(path+'/') && /^\w{26}\/?$/.test(location.pathname.slice(path.length+1))) return
    open(false)
  }
  document.addEventListener('click',click,true)
  // Old bookmarks used /new for this singleton. Replace only that history
  // entry inside EmDash, never the collection URL or the entire document.
  return {
    legacy(form) {
      if (form.hasAttribute('data-cl-settings-lookup')) return
      form.dataset.clSettingsLookup=''
      const progress=node('p','正在載入內容…',{role:'status'})
      form.prepend(progress)
      if (window.__TSR_ROUTER__?.navigate) open(true)
      else progress.replaceChildren(node('a','返回列表',{href:path}))
    },
    dispose() {
      document.removeEventListener('click',click,true)
      request?.abort()
    }
  }
}

export function mountList(toolbar,name,startSorting) {
  toolbar.dataset.clList = name
  if (name==='product_categories'||name==='news_categories') return categoryControls(toolbar,name,startSorting)
  return {toolbar,dispose() {delete toolbar.dataset.clList}}
}
