import {createElement as h, useEffect} from 'react'
import {Picker} from './picker.mjs'
import {Topic} from '../topics/admin.mjs'
import { mountTranslations } from '../locale/admin.mjs'
import { mountSections } from './sections.mjs'
import { guardConflicts } from './conflicts.mjs'
import { mountProductFilters } from './product-filters.mjs'
import { siteSections } from '../site/admin.mjs'
import './editor.css'
import './medicine.css'
import { medicinePicker } from './medicine-tree.mjs'
import { includeLegacyPhoto, syncGallery } from './gallery.mjs'
import { importedSeo } from '../site/metadata.ts'
const disposeMedicine = medicinePicker()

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
function productFormValues() {
  const original = window.fetch
  let previous
  async function read(input, init) {
    const url = new URL(input?.url ?? input, location.href)
    const method = init?.method ?? input?.method ?? 'GET'
    if (url.origin !== location.origin || !/^\/_emdash\/admin\/content\/products\/[\w-]+\/?$/.test(location.pathname) ||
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
const disposeFormValues = productFormValues()

// The existing JSON field is a catalogue projection, never a second input.
const CategoryProjection = () => h('span', {hidden:true,'data-cl-medicine-projection':''})
const StoredRelations = () => null
export const fields = {topic:Topic, categories:CategoryProjection, related:StoredRelations, featured:Picker, parent:Picker}

function LanguagePanel({collection, entry, editorDraft}) {
  const current = () => active?.id === entry.id && active.collection === collection ? active.translations : null
  useEffect(() => {
    syncEditor()
    if (!current()) return
    const owner = active
    owner.draft = editorDraft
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
    sorting = mountOrder(main, button, () => { sorting = undefined })
  } catch {
    window.alert('無法載入商品排序，請重新整理後再試。')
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
function syncEditor() {
  const collectionList = location.pathname.match(/^\/_emdash\/admin\/content\/(\w+)\/?$/)?.[1]
  if (sorting && (collectionList !== 'products' || !sorting.connected())) sorting.close()
  const toolbar = collectionList === 'products'
    ? document.querySelector('main .emdash-status-filter-trigger')?.parentElement?.parentElement : undefined
  if (productFilters?.toolbar !== toolbar) {
    productFilters?.dispose()
    productFilters = toolbar && mountProductFilters(toolbar, startSorting)
  }
  const table = (collectionList === 'products' || Object.hasOwn(siteSections, collectionList)) && document.querySelector('main table:not([data-cl-order] *)')
  const notice = document.querySelector('[data-cl-list-review]')
  if (notice && (!table || notice.nextElementSibling !== table || notice.dataset.clListReview !== collectionList)) notice.remove()
  if (table && !notice?.isConnected) {
    const message = document.createElement('p')
    message.dataset.clListReview = collectionList
    if (!['products', 'product_categories', 'news_categories'].includes(collectionList))
      message.textContent = '請開啟單筆內容核對版本，再發布、下架、捨棄或移至回收桶。這份清單不提供批次變更。'
    table.before(message)
  }
  const bar = table?.previousElementSibling
  if (collectionList !== 'products' && bar?.matches('[data-cl-list-review]')) {
    const current = bar.querySelector('#chia-order')
    if (current && current.dataset.collection !== collectionList) current.remove()
    if (!bar.querySelector('#chia-order')) {
      let control
      if (['product_categories', 'news_categories'].includes(collectionList)) {
        control = document.createElement('a')
        control.href = '/catalog-order/?collection=' + collectionList
        control.target = '_blank'
        control.rel = 'noopener'
      }
      if (control) {
        control.textContent = '管理排序'
        control.id = 'chia-order'
        control.dataset.collection = collectionList
        bar.prepend(control)
      }
    }
  }
  const [, collection, id] = location.pathname.match(/^\/_emdash\/admin\/content\/(\w+)\/(new|[a-z0-9]{26})\/?$/i) ?? []
  const enabled = collection === 'products' || Object.hasOwn(siteSections, collection)
  const canvas = enabled ? document.querySelector('[data-emdash-editor-canvas]') : null
  const form = canvas?.closest('form')
  if (active && (active.collection !== collection || active.id !== id || active.form !== form)) {
    active.dispose()
    active = null
  }
  if (form && collection === 'products') syncPublicationDate()
  else document.querySelectorAll('[data-cl-date-toggle]').forEach(button => button.remove())
  if (!form) return
  if (!active) {
    const translations = mountTranslations(form,collection)
    const disposeGuard = id === 'new' ? null : guardConflicts(form, id, collection, translations?.compare)
    active = { translations,
      id, form, collection,
      dispose() {
        this.tabs?.dispose()
        translations?.dispose()
        disposeGuard?.()
      }
    }
  }
  active.translations?.queue()
  const fields = canvas.querySelector('[data-editorial-field]')?.parentElement
  if (active.tabs && !active.tabs.matches(fields)) {
    active.section = active.tabs.selected()
    active.tabs.dispose()
    active.tabs = null
  }
  if (fields && !active.tabs) active.tabs = mountSections(fields, active.section, siteSections[collection], collection === 'homepages' && id !== 'new')
  if (active.tabs && collection === 'products') syncGallery(active)
}

const observer = new MutationObserver(syncEditor)
observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['data-editorial-field','aria-checked','aria-expanded'] })
syncEditor()
if (import.meta.hot) import.meta.hot.dispose(() => {
  observer.disconnect()
  productFilters?.dispose()
  sorting?.close()
  document.getElementById('chia-order')?.remove()
  active?.dispose()
  disposeFormValues()
  disposeMedicine()
})
