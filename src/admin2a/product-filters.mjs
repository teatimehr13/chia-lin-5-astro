import {published} from './options.mjs'
import {lineage} from '../sorting/rank.ts'

// EmDash 1.8 only accepts indexed scalar field filters. Product categories are
// arrays of translation groups. Keep the native status, permissions, search
// and order, then page the matching rows across the full result.
export async function categoryPage(read, url, init, groups) {
  const query = url.searchParams
  const page = Number(query.get('page')), size = Number(query.get('limit'))
  const matches = []
  const seen = new Set()
  query.set('limit', '100')
  for (let n = 1; ; n++) {
    query.set('page', String(n))
    const response = await read(url.href, init)
    if (!response.ok) return response
    const result = await response.json()
    const {items, total} = result.data ?? {}
    if (!result.success || !Array.isArray(items) || !Number.isSafeInteger(total))
      throw Error('商品清單讀取失敗')
    for (const item of items) {
      if (seen.has(item.id)) throw Error('商品清單已更新，請重新載入')
      seen.add(item.id)
      if (item.data.categories?.some(id => groups.has(id))) matches.push(item)
    }
    if (seen.size >= total) {
      return Response.json({...result, data:{...result.data, total:matches.length,
        items:matches.slice((page - 1) * size, page * size)}}, {headers:{'Cache-Control':'private, no-store'}})
    }
    if (!items.length) throw Error('商品清單讀取不完整')
  }
}

export function mountProductFilters(toolbar, startSorting) {
  const input = toolbar.querySelector('input[type=search]')
  const status = toolbar.querySelector('.emdash-status-filter-trigger')?.parentElement
  if (!input || status?.parentElement !== toolbar) return
  const request = new AbortController()
  const original = window.fetch
  const groups = new Map()
  const labels = new Map()
  const select = document.createElement('select')
  select.setAttribute('aria-label','商品分類')
  select.dataset.clCategory = ''
  select.add(new Option('所有分類',''))
  select.disabled = true

  // Keep the category in EmDash's query key so all filter changes reset
  // pagination and cannot reuse a page from a different category.
  // EmDash also prints the query in its no-results message.
  const marker = /^【([^】]+)】\s*/
  const current = input.value.match(marker)?.[1]
  const search = input.cloneNode(false)
  search.removeAttribute('id')
  search.value = input.value.replace(marker,'')
  input.dataset.clQuery = ''
  input.before(search)
  function updateQuery() {
    const value = (select.value ? '【' + select.selectedOptions[0].dataset.path + '】 ' : '') + search.value
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value)
    input.dispatchEvent(new Event('input',{bubbles:true}))
  }
  search.addEventListener('input',updateQuery)
  select.addEventListener('change',updateQuery)
  toolbar.addEventListener('click',event=>{
    const button = event.target.closest('button')
    if (button && /^(清除篩選條件|Clear filters)$/i.test(button.textContent.trim())) {
      select.value = ''
      queueMicrotask(updateQuery)
    }
  },{capture:true,signal:request.signal})
  const order = document.createElement('button')
  order.type = 'button'
  order.id = 'chia-order'
  order.textContent = '管理排序'
  order.addEventListener('click',()=>startSorting(order))
  toolbar.dataset.clProducts = ''
  status.after(select)
  toolbar.append(order)

  const ready = published('product_categories',request.signal).then(rows=>{
    if (request.signal.aborted) return
    const byGroup = new Map(rows.map(row=>[row.group,row]))
    const children = new Map()
    for (const row of byGroup.values()) {
      const path = lineage(row,item=>byGroup.get(item.parent?.[0]))
      const parent = path[1]?.group ?? ''
      if (!children.has(parent)) children.set(parent,[])
      children.get(parent).push(row)
      for (const ancestor of path) {
        if (!groups.has(ancestor.group)) groups.set(ancestor.group,new Set())
        groups.get(ancestor.group).add(row.group)
      }
    }
    function add(parent,parents) {
      for (const row of children.get(parent) ?? []) {
        const path = [...parents,row.title_zh]
        let label = path.join(' › ').replaceAll('】','］')
        if (labels.has(label)) label += ' (' + row.slug + ')'
        labels.set(label,row.group)
        const option = new Option('　'.repeat(parents.length)+row.title_zh,row.group)
        option.dataset.path = label
        select.add(option)
        add(row.group,path)
      }
    }
    add('',[])
    select.disabled = false
    if (current && labels.has(current)) select.value = labels.get(current)
    else if (current) updateQuery()
  }).catch(()=>{
    if (request.signal.aborted) return
    select.options[0].text = '分類讀取失敗'
    if (current) updateQuery()
  })

  // Only the numbered product list uses this adapter. A normal search,
  // other collections, single-item reads and mutations are passed through.
  async function filter(input,init) {
    if (typeof input==='string' && input.startsWith('/_emdash/api/content/products?') &&
        (init?.method ?? 'GET')==='GET') {
      const url = new URL(input,location.origin)
      const q = url.searchParams.get('q') ?? ''
      const key = q.match(marker)?.[1]
      if (key && url.searchParams.has('page') && url.searchParams.has('limit')) {
        await ready
        const included = groups.get(labels.get(key))
        if (included) {
          const term = q.replace(marker,'').trim()
          if (term) url.searchParams.set('q',term)
          else url.searchParams.delete('q')
          return categoryPage(original.bind(window),url,init,included)
        }
      }
    }
    return original.call(window,input,init)
  }
  window.fetch = filter
  return {toolbar, dispose() {
    request.abort()
    if (window.fetch === filter) window.fetch = original
    delete toolbar.dataset.clProducts
    delete input.dataset.clQuery
    search.remove()
    select.remove()
    order.remove()
  }}
}
