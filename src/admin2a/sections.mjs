import { publishedPreview } from './published.mjs'
// Keep all original controls mounted in their original order. A changed schema
// or missing field marker falls back to the native form, including new fields.
const text = ['title', 'description', 'ingredient', 'indication', 'dosage', 'notes']
const productSections = [
  ['basic', '基本資料', ['code', 'nhi', 'rank', 'categories']],
  ['images', '商品圖片', ['photo', 'gallery', 'alt_zh', 'alt_en']],
  ['zh', '中文內容', text.map(key => key + '_zh')],
  ['en', '英文內容', ['english_enabled', ...text.map(key => key + '_en')]],
  ['packaging', '包裝規格', ['packs', 'specification_zh', 'specification_en']],
  ['seo', 'SEO 設定', ['seo_title_zh', 'seo_description_zh', 'seo_title_en', 'seo_description_en']],
  ['related', '相關商品', ['related']]
]

export function mountSections(fields, previous, sections = productSections, preview = false) {
  const groups = [...sections, ['all', '顯示全部', []]]
  const index = new Map(groups.flatMap(([key, , names]) => names.map(name => [name, key])))
  const rows = [...fields.children]
  const names = rows.map(row => row.dataset.editorialField)
  if (fields.id || fields.hasAttribute('role') || new Set(names).size !== index.size ||
      names.length !== index.size || names.some(name => !index.has(name))) return

  const nav = document.createElement('div')
  nav.role = 'tablist'
  nav.setAttribute('aria-label', sections === productSections ? '商品編輯分區' : '網站內容編輯分區')
  nav.dataset.clSections = ''
  const panelId = 'cl-product-fields'
  const buttons = groups.map(([key, title]) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.role = 'tab'
    button.id = 'cl-tab-' + key
    button.setAttribute('aria-controls', panelId)
    button.dataset.clSection = key
    button.textContent = title
    button.onclick = () => select(key, true)
    nav.append(button)
    return button
  })

  function select(key, scroll = false) {
    fields.setAttribute('aria-labelledby', 'cl-tab-' + key)
    buttons.forEach(button => {
      const selected = button.dataset.clSection === key
      button.tabIndex = selected ? 0 : -1
      button.setAttribute('aria-selected', String(selected))
    })
    rows.forEach((row, i) => row.toggleAttribute('data-cl-hidden', key !== 'all' && index.get(names[i]) !== key))
    if (scroll) fields.closest('[data-emdash-editor-canvas]')?.scrollTo(0, 0)
  }
  nav.onkeydown = event => {
    const current = buttons.indexOf(event.target)
    const next = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: -1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    const tab = buttons.at(next % buttons.length)
    tab.focus()
    tab.click()
  }
  const reveal = event => {
    if (event.target.closest('[data-cl-hidden]')) select('all')
  }
  fields.addEventListener('invalid', reveal, true)
  fields.id = panelId
  fields.role = 'tabpanel'
  fields.before(nav)
  const disposePreview = preview ? publishedPreview(nav) : null
  const requested = new URLSearchParams(location.search).get('field')?.split('.')[0]
  select(index.get(requested) || previous || 'basic')

  return {
    selected: () => nav.querySelector('[aria-selected="true"]')?.dataset.clSection,
    matches: current => current === fields && nav.parentElement === fields.parentElement &&
      rows.length === fields.childElementCount &&
      rows.every((row, i) => row.parentElement === fields && row.dataset.editorialField === names[i]),
    dispose() {
      disposePreview?.()
      nav.remove()
      fields.removeEventListener('invalid', reveal, true)
      fields.removeAttribute('role')
      fields.removeAttribute('id')
      fields.removeAttribute('aria-labelledby')
      for (const row of rows) row.removeAttribute('data-cl-hidden')
    }
  }
}
