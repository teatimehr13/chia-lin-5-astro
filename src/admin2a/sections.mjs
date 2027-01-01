import {createElement as h, useLayoutEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {Tabs} from '@cloudflare/kumo/components/tabs'
import { mountPage } from './page.mjs'
// Keep all original controls mounted in their original order. A changed schema
// or missing field marker falls back to the native form, including new fields.
const text = ['title', 'description', 'ingredient', 'indication', 'dosage', 'notes']
const productSections = [
  ['basic', '基本資料', ['code', 'nhi', 'rank', 'categories']],
  ['images', '商品圖片', ['photo', 'gallery', 'alt_zh', 'alt_en']],
  ['content', '商品內容', text.flatMap(key => [key + '_zh', key + '_en'])],
  ['packaging', '包裝規格', ['packs', 'specification_zh', 'specification_en']]
]
const overrides = ['seo_title_zh', 'seo_description_zh', 'seo_title_en', 'seo_description_en']

// Kumo owns the tab strip. The existing EmDash form stays mounted as a
// shared panel, including during validation and translation jumps.
function SectionTabs({nav, label, value, tabs, onValueChange}) {
  useLayoutEffect(() => {
    const list = nav.querySelector('[role=tablist]')
    list.setAttribute('aria-label', label)
    if (list.scrollWidth <= list.clientWidth) return
    // A field jump does not focus the tab. Reveal it without scrolling the canvas.
    const tab = list.querySelector('[aria-selected=true]')?.getBoundingClientRect()
    const bounds = list.getBoundingClientRect()
    if (tab) list.scrollLeft += tab.left < bounds.left ? tab.left - bounds.left : Math.max(0, tab.right - bounds.right)
  }, [nav, label, value])
  return h(Tabs, {variant:'underline', activateOnFocus:true, tabs, value, onValueChange})
}

export function mountSections(fields, previous, sections = productSections, owner) {
  const product = sections === productSections
  const legacy = sections.some(([k])=>k==='footer') && !fields.querySelector('[data-editorial-field="footer_menu"]')
  const groups = legacy ? [['basic','基本設定',['title_zh','logo']],sections[1]] : sections
  const index = new Map(groups.flatMap(([key, , names]) => names.map(name => [name, key])))
  if (product) {
    index.set('related', null)
    index.set('english_enabled', null)
    for (const name of overrides) index.set(name, 'basic')
  }
  if (!product) for (const key of ['rank','fax','navigation']) if (index.has(key)) index.set(key,null)
  const rows = [...fields.children]
  const names = rows.map(row => row.dataset.editorialField)
  if (fields.id || fields.hasAttribute('role') || new Set(names).size !== index.size ||
      names.length !== index.size || names.some(name => !index.has(name))) return

  // Keep the native label and textarea association, including older schemas.
  if (product) {
    for (const lang of ['zh', 'en']) {
      const label = fields.querySelector('[data-editorial-field="specification_' + lang + '"] label span')?.firstChild
      if (label?.nodeType === Node.TEXT_NODE) label.data = label.data.replace('規格原文', '產品規格')
    }
  }

  const nav = document.createElement('div')
  nav.dataset.clSections = ''
  const panelId = 'cl-product-fields'
  const root = createRoot(nav)
  const label = product ? '商品編輯分區' : '網站內容編輯分區'
  const tabs = groups.filter(([key]) => key !== null).map(([key, title]) => ({
    value: key,
    label: title,
    render: props => h('button', {...props, type:'button', id:'cl-tab-' + key,
      'aria-controls':panelId, 'data-cl-section':key})
  }))
  let selected
  const onValueChange = key => select(key, true)

  // Do not move React-owned inputs. Insert one disclosure before the first
  // override and show the original controls only on the basic tab.
  let advanced, toggle
  if (product) {
    advanced = document.createElement('div')
    advanced.dataset.clAdvanced = ''
    toggle = document.createElement('button')
    toggle.type = 'button'
    toggle.textContent = '進階設定'
    toggle.setAttribute('aria-expanded','false')
    toggle.onclick = () => {
      toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'))
      select('basic')
    }
    const hint = document.createElement('p')
    hint.textContent = '搜尋標題與摘要會依商品資料自動產生。只需填寫想自行指定的內容，清空即可恢復自動設定。'
    advanced.append(toggle,hint)
    rows[names.indexOf(overrides[0])].before(advanced)
    for (const name of overrides) {
      const input = rows[names.indexOf(name)].querySelector('input, textarea')
      if (input) input.placeholder = '留白自動產生'
    }
  }
  const page = ['products','homepages','site_pages','news'].includes(owner?.collection)
    ? mountPage(owner,fields,nav,()=>select(selected)) : null
  function select(key, scroll = false) {
    fields.setAttribute('aria-labelledby', 'cl-tab-' + key)
    if (selected !== key) {
      selected = key
      root.render(h(SectionTabs, {nav, label, value:key, tabs, onValueChange}))
    }
    if (advanced) advanced.hidden = key !== 'basic'
    const expanded = toggle?.getAttribute('aria-expanded') === 'true'
    rows.forEach((row, i) => {
      const hidden = index.get(names[i]) !== key || (product && overrides.includes(names[i]) && !expanded)
      row.toggleAttribute('data-cl-hidden', hidden)
    })
    page?.sync(key)
    if (scroll) fields.closest('[data-emdash-editor-canvas]')?.scrollTo(0, 0)
  }
  const reveal = event => {
    const row = event.target.closest('[data-editorial-field]')
    if (!row || (!page && !row.hasAttribute('data-cl-hidden'))) return
    if (page) page.reveal(typeof event.detail==='string' ? event.detail : event.target.id.replace(/^field-/,''))
    const name = row.dataset.editorialField
    if (product && overrides.includes(name)) toggle.setAttribute('aria-expanded','true')
    select(index.get(name) || 'basic')
  }
  fields.addEventListener('invalid', reveal, true)
  fields.addEventListener('cl-reveal-field', reveal)
  fields.id = panelId
  fields.role = 'tabpanel'
  nav.hidden = tabs.length === 1
  fields.before(nav)
  const pageTitle = {products:owner?.id==='new'?'新增商品':'編輯商品',homepages:'首頁',site_settings:'網站設定',site_pages:'聯絡與隱私'}[owner?.collection]
  let heading
  if (pageTitle) {
    heading = document.createElement('h1')
    heading.className = 'cl-page-heading'
    heading.textContent = pageTitle
    const notice = fields.parentElement.querySelector(':scope > [data-cl-translation]')
    ;(notice ?? nav).before(heading)
  }
  page?.reveal(new URLSearchParams(location.search).get('field')||'')
  const requested = new URLSearchParams(location.search).get('field')?.split('.')[0]
  if (product && overrides.includes(requested)) toggle.setAttribute('aria-expanded','true')
  select(index.get(requested) || (tabs.some(tab=>tab.value===previous) ? previous : 'basic'))

  return {
    page,
    selected: () => selected,
    matches: current => current === fields && nav.parentElement === fields.parentElement &&
      rows.length + (advanced ? 1 : 0) === fields.childElementCount && (!advanced || advanced.parentElement === fields) &&
      rows.every((row, i) => row.parentElement === fields && row.dataset.editorialField === names[i]),
    dispose() {
      page?.dispose()
      heading?.remove()
      advanced?.remove()
      root.unmount()
      nav.remove()
      fields.removeEventListener('invalid', reveal, true)
      fields.removeEventListener('cl-reveal-field', reveal)
      fields.removeAttribute('role')
      fields.removeAttribute('id')
      fields.removeAttribute('aria-labelledby')
      for (const row of rows) row.removeAttribute('data-cl-hidden')
    }
  }
}
