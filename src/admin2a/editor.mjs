import {editorAccess} from './editor-access.mjs'
import {FeaturedPicker} from './featured.mjs'
import {FooterMenu,Social,mountSettings,SettingText} from './settings.mjs'
import {createElement as h, useEffect} from 'react'
import {Picker} from './picker.mjs'
import {Topic} from '../topics/admin.mjs'
import { mountTranslations, revealField } from '../locale/admin.mjs'
import { withEditorEnglish } from '../locale/status.mjs'
import { mountSections } from './sections.mjs'
import { guardConflicts } from './conflicts.mjs'
import { mountProductFilters } from './product-filters.mjs'
import { siteSections } from '../site/admin.mjs'
import './editor.css'
import './medicine.css'
import { medicinePicker } from './medicine-tree.mjs'
import { includeLegacyPhoto, syncGallery, revealGalleryError } from './gallery.mjs'
import { importedSeo } from '../site/metadata.ts'
import {mountList,settingsShortcut} from './lists.mjs'
const disposeMedicine = medicinePicker()
const settingsNav = settingsShortcut()
const homeNav = settingsShortcut('homepages','home')
const contactNav = settingsShortcut('site_pages','pages')

// Display auto-filled import values as empty overrides. Keep the exact
// stored copies on unrelated saves, and stop copying if their source changes.
function defaults(item, data) {
  const result = {}
  for (const lang of ['zh','en']) {
    const title = data['title_'+lang]
    const auto = importedSeo(item.slug, title, data['ingredient_'+lang], lang === 'en')
    if (auto.title) {
      result['seo_title_'+lang] = auto.title
      result['alt_'+lang] = title + (lang === 'en' ? ' image 1' : ' 圖片 1')
    }
    if (auto.description) result['seo_description_'+lang] = auto.description
  }
  return result
}
// EmDash can restore a draft directly from the raw revision, while the live
// editor view already hides imported copies. Compare both in the same form.
function productComparison(item,data) {
  if (!item || !data) return data
  const fields = {...data}
  for (const [key,value] of Object.entries(defaults(item,data))) {
    if (fields[key] === value) fields[key] = ''
  }
  return fields
}
function editorFormValues() {
  const original = window.fetch
  let previous
  async function read(input, init) {
    const url = new URL(input?.url ?? input, location.href)
    const method = init?.method ?? input?.method ?? 'GET'
    if (url.origin !== location.origin) return original(input, init)
    const owner = active
    // New records do not have a conflict guard until the first POST succeeds.
    if (method==='POST' && owner?.id==='new' && url.pathname.replace(/\/$/,'')==='/_emdash/api/content/'+owner.collection) {
      if (typeof init?.body==='string' && ['products','news'].includes(owner.collection)) {
        const body=JSON.parse(init.body)
        body.data=withEditorEnglish(owner.collection,body.data)
        init={...init,body:JSON.stringify(body)}
      }
      const result=await original(input,init)
      if (result.status===400 || result.status===422) {
        const payload=await result.clone().json().catch(()=>null)
        if (owner===active) {
          owner.translations?.validation(payload?.error)
          if (owner.collection==='products') revealGalleryError(owner.form,payload?.error)
        }
      }
      return result
    }
    if (!/^\/_emdash\/admin\/content\/products\/[\w-]+\/?$/.test(location.pathname) ||
        !/^\/_emdash\/api\/content\/products\/[\w-]+\/?$/.test(url.pathname) || !['GET','PUT'].includes(method))
      return original(input, init)
    if (method === 'PUT' && previous && typeof init?.body === 'string') {
      const body = JSON.parse(init.body)
      if (body._rev && body._rev === previous.rev && body.data) {
        const auto = defaults(previous, {...previous.sources, ...body.data})
        for (const [key, value] of Object.entries(previous.copies)) {
          // The native form can omit untouched inputs or resubmit the last
          // stored value. Clear stale copies explicitly when a source changes.
          if (!body.data[key] || body.data[key] === value) body.data[key] = auto[key] === value ? value : ''
        }
        init = {...init, body:JSON.stringify(body)}
      }
    }
    const response = await original(input, init)
    if (!response.ok) return response
    const result = await response.clone().json().catch(() => null)
    const item = result?.data?.item
    if (!item?.data) return response
    const copies = {}
    let changed = includeLegacyPhoto(item.data)
    for (const row of [item.data, item.liveData]) {
      if (!row) continue
      for (const [key,value] of Object.entries(defaults(item,row))) {
        if (row[key] !== value) continue
        if (row === item.data) copies[key] = value
        row[key] = ''
        changed = true
      }
    }
    const {title_zh,title_en,ingredient_zh,ingredient_en} = item.data
    previous = {rev:result.data._rev, slug:item.slug, copies, sources:{title_zh,title_en,ingredient_zh,ingredient_en}}
    return changed ? Response.json(result, {status:response.status, headers:response.headers}) : response
  }
  window.fetch = read
  return () => { if (window.fetch === read) window.fetch = original }
}
const disposeFormValues = editorFormValues()

// The existing JSON field is a catalogue projection, never a second input.
const CategoryProjection = () => h('span', {hidden:true,'data-cl-medicine-projection':''})
const StoredRelations = () => null
export const fields = {settingText:SettingText,footerMenu:FooterMenu,social:Social,topic:Topic, categories:CategoryProjection, related:StoredRelations, featured:FeaturedPicker, parent:Picker}

function LanguagePanel({collection, entry, editorDraft}) {
  const current = () => active?.id === entry.id && active.collection === collection ? active.translations : null
  useEffect(() => {
    syncEditor()
    if (!current()) return
    const owner = active
    owner.draft = editorDraft
    owner.tabs?.page?.queue()
    const disconnect = owner.translations.connect(editorDraft)
    return () => {
      if (owner.draft === editorDraft) owner.draft = null
      disconnect()
    }
  }, [collection, entry.id, editorDraft])
  return h('button', {type:'button', 'data-cl-review':'', onClick:() => current()?.review()}, '核對目前英文欄位')
}
export const contentEditorPanels = [{
  id:'english', title:'英文翻譯', collections:['products', ...Object.keys(siteSections)], component:LanguagePanel
}]

// The 1.8 adminEntry runs before the SPA mounts. Its sidebar API has no layout
// or before-submit hook. Enhance only supported collection forms, including /new.
let active, sorting, productFilters
async function startSorting(button) {
  const main = button.closest('main')
  if (!main || sorting || button.disabled) return
  button.disabled = true
  try {
    const { mountOrder } = await import('../sorting/inline')
    if (!button.isConnected || !main.isConnected) return
    const controls = productFilters
    if (!controls?.toolbar.contains(button)) return
    sorting = mountOrder(main, button, controls.name, () => { sorting = undefined; controls.refresh?.() })
  } catch {
    window.alert('無法載入排序，請重新整理後再試。')
  } finally {
    button.disabled = false
  }
}
// Keep EmDash's date control and its dialog mounted in the original panel.
function syncPublicationDate() {
  for (const stamps of document.querySelectorAll('[data-settings-section="publish"] [data-testid="content-timestamps"]')) {
    const date = stamps.querySelector(':scope > dl')
    const existing = stamps.querySelector('[data-cl-date-toggle]')
    if (!date) { existing?.remove(); continue }
    if (existing) continue
    const toggle = document.createElement('button')
    toggle.type = 'button'
    toggle.dataset.clDateToggle = ''
    toggle.textContent = document.documentElement.lang.startsWith('en') ? 'Publication date' : '發佈日期'
    toggle.setAttribute('aria-expanded','false')
    toggle.onclick = () => toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'))
    date.before(toggle)
  }
}
// EmDash focuses the margin composer before the settings pane has collapsed.
// Its absolute card then moves with the field, after the browser has scrolled.
function followComment(canvas) {
  const layout=new MutationObserver(reveal)
  let input
  function reveal() {
    if (document.activeElement!==input) return
    const box=input.getBoundingClientRect()
    const view=canvas.getBoundingClientRect()
    if (box.top<view.top || box.bottom>view.bottom) {
      input.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})
    }
  }
  function focus({target}) {
    const card=target.matches('aside textarea') && target.closest('aside .absolute')
    if (!card) return
    layout.disconnect()
    input=target
    layout.observe(card,{attributeFilter:['style']})
    reveal()
  }
  function stop() {
    layout.disconnect()
    input=undefined
  }
  canvas.addEventListener('focusin',focus)
  canvas.addEventListener('focusout',stop)
  return ()=>{
    stop()
    canvas.removeEventListener('focusin',focus)
    canvas.removeEventListener('focusout',stop)
  }
}
function syncEditor() {
  const collectionList = location.pathname.match(/^\/_emdash\/admin\/content\/(\w+)\/?$/)?.[1]
  if (sorting && (collectionList !== sorting.name || !sorting.connected())) sorting.close()
  const list = collectionList === 'products' || Object.hasOwn(siteSections, collectionList)
  const toolbar = list ? document.querySelector('main .emdash-status-filter-trigger')?.parentElement?.parentElement : undefined
  if (productFilters && (productFilters.toolbar !== toolbar || productFilters.name !== collectionList)) {
    productFilters.dispose()
    productFilters = undefined
  }
  if (toolbar && !productFilters) {
    const controls = collectionList === 'products' ? mountProductFilters(toolbar, startSorting) : mountList(toolbar,collectionList,startSorting)
    if (controls) productFilters = {...controls,name:collectionList}
  }
  const table = list && document.querySelector('main table:not([data-cl-order] *,[data-cl-tree] *)')
  if (table) table.dataset.clProtected = collectionList
  const [, collection, id] = location.pathname.match(/^\/_emdash\/admin\/content\/(\w+)\/(new|[a-z0-9]{26})\/?$/i) ?? []
  const enabled = collection === 'products' || Object.hasOwn(siteSections, collection)
  const canvas = enabled ? document.querySelector('[data-emdash-editor-canvas]') : null
  const form = canvas?.closest('form')
  if (active && (active.collection !== collection || active.id !== id || active.form !== form)) {
    active.dispose()
    active = null
  }
  if (form && collection==='homepages' && id==='new') return homeNav.legacy(form)
  if (form && collection==='site_pages' && id==='new') return contactNav.legacy(form)
  if (form && collection==='site_settings' && id==='new') return settingsNav.legacy(form)
  if (form) syncPublicationDate()
  else document.querySelectorAll('[data-cl-date-toggle]').forEach(button => button.remove())
  if (!form) return
  if (!active) {
    form.dataset.clEditor = collection
    const translations = mountTranslations(form,collection,collection==='products' ? productComparison : undefined)
    const disposeGuard = id === 'new' ? null : guardConflicts(form, id, collection, item=>{
      if (collection==='site_settings' && active?.id===id && item?.data) active.initial ??= structuredClone(item.data)
      if(active?.id===id&&active.collection===collection){
        active.publicItem=item
        active.access?.sync()
      }
      translations?.compare(item)
    },(error,data)=>{
      if (error?.code==='HOME_SLIDES' && collection==='homepages') {
        const index=data?.slides?.findIndex(slide=>!slide?.desktop?.id)
        const key=index>=0?'slides.'+index+'.desktop':'slides'
        requestAnimationFrame(()=>{if (active?.form===form) revealField(form,key)})
      } else {
        translations?.validation(error)
        if (collection==='products') revealGalleryError(form,error)
      }
    })
    const disposeComment = followComment(canvas)
    active = { translations,
      id, form, collection,
      dispose() {
        this.access?.dispose()
        disposeComment()
        delete form.dataset.clEditor
        this.settings?.()
        this.tabs?.dispose()
        translations?.dispose()
        disposeGuard?.()
      }
    }
  }
  active.access ??= editorAccess(active)
  active.access.sync()
  active.translations?.queue()
  active.tabs?.page?.queue()
  const fields = canvas.querySelector('[data-editorial-field]')?.parentElement
  if (active.tabs && !active.tabs.matches(fields)) {
    active.section = active.tabs.selected()
    active.settings?.()
    active.settings = null
    active.tabs.dispose()
    active.tabs = null
  }
  if (fields && !active.tabs) active.tabs = mountSections(fields, active.section, siteSections[collection], active)
  if (active.tabs && collection === 'site_settings' && !active.settings) active.settings = mountSettings(active,fields)
  if (active.tabs && collection === 'products') syncGallery(active)
}

const observer = new MutationObserver(syncEditor)
observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['data-editorial-field','aria-checked','aria-expanded','aria-selected','href'] })
syncEditor()
if (import.meta.hot) import.meta.hot.dispose(() => {
  observer.disconnect()
  productFilters?.dispose()
  sorting?.close()
  document.getElementById('chia-order')?.remove()
  active?.dispose()
  disposeFormValues()
  settingsNav.dispose()
  homeNav.dispose()
  contactNav.dispose()
  disposeMedicine()
})
