// Use native EmDash controls and its versioned saver. Bilingual terms are managed
// in product_categories. The side panel only assigns published terms.
const api = '/_emdash/api/'
const termPath = api + 'taxonomies/chia_medicine/terms'
const assignment = /^\/_emdash\/api\/content\/products\/[a-z0-9]{26}\/terms\/chia_medicine$/i
const selector = '[role=group][aria-label*="藥品分類"]'
const normalize = s => s.normalize('NFKC').toLowerCase().trim()
const flatten = (list, parents = []) => list.flatMap(t => [
  {id:t.id, label:t.label, slug:t.slug, parents}, ...flatten(t.children ?? [], [...parents,t.id])
])

export function applyHierarchy(tree, {termIds, expected}) {
  const wanted = new Set(termIds)
  const removed = new Set(expected.filter(id => !wanted.has(id)))
  const drop = new Set()
  for (const item of tree) {
    if (!wanted.has(item.id)) continue
    if (item.parents.some(id => removed.has(id))) drop.add(item.id)
    else if (!expected.includes(item.id) && item.parents.some(id => !wanted.has(id)))
      throw Error('請先勾選上層分類。')
  }
  // Never discard an unrelated or unresolved assignment.
  return termIds.filter(id => !drop.has(id))
}

export function medicinePicker() {
  const original = window.fetch.bind(window)
  let tree, loading
  function load() {
    if (tree) return Promise.resolve(tree)
    return loading ??= original(termPath+'?locale=zh-TW&includeCounts=false&resolveFallback=true',
      {headers:{'X-EmDash-Request':'1'},cache:'no-store'}).then(async res => {
      const json = await res.json()
      if (!res.ok || !json.success) throw Error('分類讀取失敗')
      return tree = flatten(json.data.terms)
    }).finally(()=>{loading=null})
  }
  async function fetchTerms(input,init) {
    const method = init?.method ?? input?.method ?? 'GET'
    if (method === 'GET') return original(input,init)
    const url = new URL(input?.url ?? input,location.href)
    if (url.origin === location.origin) {
      if (method === 'POST' && assignment.test(url.pathname)) {
        try {
          const body = JSON.parse(init.body)
          body.termIds = applyHierarchy(await load(),body)
          init = {...init,body:JSON.stringify(body)}
        } catch (err) {
          return Response.json({success:false,error:{code:'CATEGORY_TREE',message:err.message}},{status:422})
        }
      }
    }
    return original(input,init)
  }
  window.fetch = fetchTerms

  const mounted = new WeakSet()
  function mount(group) {
    const source = document.querySelector('input[role=searchbox][aria-controls="'+CSS.escape(group.id)+'"]')
    if (!source || mounted.has(group)) return
    mounted.add(group)
    const search = source.cloneNode(false)
    search.removeAttribute('id')
    search.removeAttribute('aria-describedby')
    search.placeholder = document.documentElement.lang.startsWith('en') ? 'Search categories' : '搜尋藥品分類'
    search.setAttribute('aria-label',search.placeholder)
    source.before(search)
    source.hidden = true
    source.style.display = 'none'
    const hint = document.createElement('p')
    hint.className = 'cl-category-status'
    hint.role = 'status'
    hint.hidden = true
    group.before(hint)
    let options = []
    function refresh() {
      if (!group.isConnected || !tree) return
      const query = normalize(search.value)
      const matches = tree.filter(t=>normalize(t.label).includes(query) || normalize(t.slug).includes(query))
      const show = new Set(matches.flatMap(t=>[...t.parents,t.id]))
      hint.hidden=!!show.size
      if (!show.size) hint.textContent='沒有符合的分類'
      const rows = [...group.children]
      const controls = rows.map(row=>row.querySelector('[role=checkbox]'))
      if (rows.length !== tree.length || rows.some((r,i)=>!controls[i] || r.textContent.trim()!==tree[i].label)) {
        group.inert=true
        hint.hidden=false
        hint.textContent='分類已變更，請重新整理後再試。'
        return
      }
      group.inert=false
      const selected = new Set(tree.filter((t,i)=>controls[i].getAttribute('aria-checked')==='true').map(t=>t.id))
      options = []
      tree.forEach((t,i)=>{
        const row = rows[i], box = controls[i]
        const disabled = !selected.has(t.id) && t.parents.some(id=>!selected.has(id))
        row.hidden = !show.has(t.id)
        row.toggleAttribute('data-cl-locked',disabled)
        box.setAttribute('aria-disabled',String(disabled))
        box.tabIndex = disabled ? -1 : 0
        if (!row.hidden && !disabled) options.push(box)
      })
    }
    group.inert=true
    const observer = new MutationObserver(refresh)
    observer.observe(group,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-checked']})
    const focus = ()=>search.focus({preventScroll:true})
    source.addEventListener('focus',focus)
    requestAnimationFrame(focus)
    search.addEventListener('input',refresh)
    function keys(e) {
      if (e.isComposing || e.keyCode===229) return
      const active = e.target.closest('[role=checkbox]')
      if (['ArrowDown','ArrowUp'].includes(e.key)) {
        e.preventDefault();e.stopPropagation()
        if(!options.length)return
        const index=options.indexOf(active)
        const next=e.key==='ArrowDown' ? index+1 : index<=0 ? options.length-1 : index-1
        options[next%options.length].focus()
      } else if (!active && (e.key==='Enter'||(e.key==='Backspace'&&!search.value))) {
        e.preventDefault();e.stopPropagation()
        if (e.key==='Backspace') {
          source.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:e.key}))
        } else if (options.length) {
          const match = options.find(el=>normalize(el.closest('label')?.innerText??'')===normalize(search.value))
          const target = match ?? options.find(el=>el.getAttribute('aria-checked')!=='true')
          target?.click()
        }
      }
    }
    search.addEventListener('keydown',keys,true)
    group.addEventListener('keydown',keys,true)
    const block = e=>{
      if(e.target.closest('[data-cl-locked]')) {e.preventDefault(); e.stopImmediatePropagation()}
    }
    for (const type of ['click','pointerdown','keydown']) group.addEventListener(type,block,true)
    tree=null
    load().then(refresh).catch(()=>{
      hint.hidden=false
      hint.textContent='分類讀取失敗，請重新開啟選單。'
    })
  }
  function sync() {
    if (!location.pathname.startsWith('/_emdash/admin/content/products/')) return
    document.querySelectorAll(selector).forEach(mount)
    for (const title of document.querySelectorAll('[data-toast-title]')) {
      const surface = title.closest('[data-kumo-part=surface]')
      if (surface && title.textContent.includes('藥品分類') &&
          /立即儲存；分類項目|Saved immediately; term changes/.test(surface.textContent))
        surface.parentElement.hidden = true
    }
  }
  const observer = new MutationObserver(sync)
  observer.observe(document.body,{childList:true,subtree:true})
  sync()
  return ()=>{ observer.disconnect(); if (window.fetch===fetchTerms) window.fetch=original }
}
