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
  nav.role = 'tablist'
  nav.setAttribute('aria-label', sections === productSections ? '商品編輯分區' : '網站內容編輯分區')
  nav.dataset.clSections = ''
  const panelId = 'cl-product-fields'
  const tabs = groups.filter(([key])=>key!==null)
  const buttons = tabs.map(([key, title]) => {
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
    ? mountPage(owner,fields,nav,()=>select(nav.querySelector('[aria-selected=true]').dataset.clSection)) : null
  function select(key, scroll = false) {
    fields.setAttribute('aria-labelledby', 'cl-tab-' + key)
    buttons.forEach(button => {
      const selected = button.dataset.clSection === key
      button.tabIndex = selected ? 0 : -1
      button.setAttribute('aria-selected', String(selected))
    })
    if (advanced) advanced.hidden = key !== 'basic'
    const expanded = toggle?.getAttribute('aria-expanded') === 'true'
    rows.forEach((row, i) => {
      const hidden = index.get(names[i]) !== key || (product && overrides.includes(names[i]) && !expanded)
      row.toggleAttribute('data-cl-hidden', hidden)
    })
    page?.sync(key)
    // Validation and translation jumps also switch tabs. Scroll just the
    // tab strip so focusing the target field keeps control of the canvas.
    if (nav.scrollWidth > nav.clientWidth) {
      const tab=nav.querySelector('[aria-selected=true]').getBoundingClientRect()
      const bounds=nav.getBoundingClientRect()
      const delta=tab.left<bounds.left ? tab.left-bounds.left : Math.max(0,tab.right-bounds.right)
      if (delta) nav.scrollLeft+=delta
    }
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
  select(index.get(requested) || (tabs.some(([k])=>k===previous) ? previous : 'basic'))

  return {
    page,
    selected: () => nav.querySelector('[aria-selected="true"]')?.dataset.clSection,
    matches: current => current === fields && nav.parentElement === fields.parentElement &&
      rows.length + (advanced ? 1 : 0) === fields.childElementCount && (!advanced || advanced.parentElement === fields) &&
      rows.every((row, i) => row.parentElement === fields && row.dataset.editorialField === names[i]),
    dispose() {
      page?.dispose()
      heading?.remove()
      advanced?.remove()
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
