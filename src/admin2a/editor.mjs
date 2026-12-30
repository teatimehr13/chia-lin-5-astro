import {createElement as h, useEffect} from 'react'
import {Picker} from './picker.mjs'
import {Topic} from '../topics/admin.mjs'
import { mountTranslations } from '../locale/admin.mjs'
import { mountSections } from './sections.mjs'
import { guardConflicts } from './conflicts.mjs'
import { siteSections } from '../site/admin.mjs'
import './editor.css'

export const fields = {topic:Topic, categories:Picker, related:Picker, featured:Picker, parent:Picker}

function LanguagePanel({collection, entry, editorDraft}) {
  const current = () => active?.id === entry.id && active.collection === collection ? active.translations : null
  useEffect(() => {
    syncEditor()
    return current()?.connect(editorDraft)
  }, [collection, entry.id, editorDraft])
  return h('button', {type:'button', 'data-cl-review':'', onClick:() => current()?.review()}, '核對目前英文欄位')
}
export const contentEditorPanels = [{
  id:'english', title:'英文翻譯', collections:['products', ...Object.keys(siteSections)], component:LanguagePanel
}]

// The 1.8 adminEntry runs before the SPA mounts. Its sidebar API has no layout
// or before-submit hook. Enhance only supported collection forms, including /new.
let active
function syncEditor() {
  const collectionList = location.pathname.match(/^\/_emdash\/admin\/content\/(\w+)\/?$/)?.[1]
  const table = (collectionList === 'products' || Object.hasOwn(siteSections, collectionList)) && document.querySelector('table')
  const notice = document.querySelector('[data-cl-list-review]')
  if (table && !notice) {
    const message = document.createElement('p')
    message.dataset.clListReview = ''
    message.textContent = '請開啟單筆內容核對版本，再發布、下架、捨棄或移至回收桶。這份清單不提供批次變更。'
    table.before(message)
  } else if (!table) notice?.remove()
  const list = location.pathname.match(/^\/_emdash\/admin\/content\/(products|product_categories|news_categories)\/?$/)?.[1]
  const link=document.getElementById('chia-order')
  if (list && !link) {
    const anchor=document.createElement('a')
    anchor.id='chia-order'
    anchor.textContent='管理排序 ↗'
    anchor.target='_blank'
    anchor.rel='noopener'
    document.body.append(anchor)
  }
  if (list) document.getElementById('chia-order').href='/catalog-order/?collection='+list
  else link?.remove()
  const [, collection, id] = location.pathname.match(/^\/_emdash\/admin\/content\/(\w+)\/(new|[a-z0-9]{26})\/?$/i) ?? []
  const enabled = collection === 'products' || Object.hasOwn(siteSections, collection)
  const canvas = enabled ? document.querySelector('[data-emdash-editor-canvas]') : null
  const form = canvas?.closest('form')
  if (active && (active.collection !== collection || active.id !== id || active.form !== form)) {
    active.dispose()
    active = null
  }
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
}

const observer = new MutationObserver(syncEditor)
observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['data-editorial-field','aria-checked','aria-expanded'] })
syncEditor()
if (import.meta.hot) import.meta.hot.dispose(() => {
  observer.disconnect()
  active?.dispose()
})
