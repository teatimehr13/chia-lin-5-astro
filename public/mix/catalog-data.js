'use strict'

// 目錄、首頁與詢價預覽共用同一份當頁資料。id 是陣列索引，wpId 是語言別文章 ID，跨語身分採商品 productId。
;(() => {
  const source = window.ChiaWP?.catalog || {}
  const english = source.lang === 'en'
  const value = v => String(v ?? '')
  const normalize = s => value(s).normalize('NFKC').toLowerCase().replace(/[\s-]/g, '')
  const entities = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}
  // 所有寫入 innerHTML 的純文字及引號包覆的屬性用 text()。textContent、setAttribute 保持原文。
  const text = s => value(s).replace(/[&<>"']/g, c => entities[c])
  const names = new Set(), duplicates = new Set()
  const groups = Array.isArray(source.groups) ? source.groups : []
  const card = (item, id) => {
    const title = value(item.title).trim().replace(/\s+/g, ' ')
    if (names.has(title)) duplicates.add(title)
    names.add(title)
    const code = value(item.code).trim()
    const spec = value(item.spec)
    const group = value(item.group), subgroup = value(item.subgroup)
    // 兩個字的英文廠牌（例如 Chia Lin）由伺服器依原始品名拆分，排序與首屏共用。
    const split = title.indexOf(' ')
    const brand = item.brand ?? (split < 0 || /^(?:小藥盒|Pill Jars\b)/.test(title) ? '' : title.slice(0, split))
    const name = item.name ?? (brand ? title.slice(brand.length + 1) : title)
    return { ...item, id, title, code, spec, group, subgroup, brand, name,
      fields: { ...item.fields, product_id:code, specification:spec },
      keywords: normalize([title, spec, group, subgroup, code, item.fields?.nhi_code].join(' ')) }
  }
  const items = (Array.isArray(source.items) ? source.items : []).map(card)

  // 同名以品號區分。缺品號或品號撞號時不要用陣列索引猜測對應。
  const byCode = new Map()
  function index(rows) {
    byCode.clear()
    const seen = new Map()
    for (const p of rows) {
      const key = p.code.toUpperCase()
      if (!key) continue
      if (seen.has(key)) byCode.delete(seen.get(key))
      else {
        seen.set(key,p.code)
        byCode.set(p.code,p)
      }
    }
  }
  index(items)
  const featured = [...new Set((source.featured || []).map(code => byCode.get(value(code))?.id).filter(Number.isInteger))]
  const hint = english ? 'Name, brand, spec, category, product or NHI code' : '品名、廠牌、規格、分類、品號或健保碼'
  const shortHint = english ? 'Name, brand or code' : '品名、廠牌或品號'
  const desktop = window.matchMedia?.('(min-width:1081px)')
  const number = p => p.code ? (english ? 'No. ' : '品號 ') + p.code : ''
  const label = p => duplicates.has(p.title) && p.code ? p.title + ' ' + number(p) : p.title
  const copyLine = p => [p.title, p.spec, number(p)].filter(Boolean).join('　')
  let directory=items
  let request
  function loadSearch() {
    if (!source.partial) return Promise.resolve()
    return request ||= fetch('/api/catalogue.json?lang='+source.lang,{cache:'no-store'}).then(r=>{
      if(!r.ok) throw Error('catalogue')
      return r.json()
    }).then(rows=>{
      // 搜尋期間可能已重新發布。舊索引不可被重用為另一件商品或另一版。
      const current=new Map(items.map(p=>[p.productId,p]))
      names.clear()
      duplicates.clear()
      directory=rows.map(row=>{
        const previous=current.get(row.productId)
        const old=previous?.code===row.code && previous.selectionVersion===row.selectionVersion ? previous : null
        const next=card(row,old?.id??items.length)
        if(old)Object.assign(old,next)
        else items.push(next)
        return old??next
      })
      index(directory)
    }).catch(e=>{request=null;throw e})
  }
  const search = query => {
    const q = normalize(query)
    return directory.filter(p => p.keywords.includes(q))
  }
  const typeset = name => text(name).replace(/Vitamin C|K2\+D3|\d+(?:\.\d+)?(?:mg|gm|IU|ml)|-複方/g, '<span class="term">$&</span>')
  const formatSpec = v => text(v).replace(/(?:[\u4e00-\u9fff]{1,2}-)?\d+(?:\.\d+)?(?:[a-zA-Z]+|片|錠|包|支)(?:\/支)?(?: *\([^()]+\))?|\([^()]+\)/g, '<span class="pack-unit">$&</span>')
  const summary = p => '<small class="pack-summary">' + (p.code ? text(number(p)) + ' · ' : '') +
    formatSpec(p.spec || (english ? 'Specification unavailable' : '規格未提供')) + '</small>'

  // v2 僅保存 [原品號, 數量, 跨語商品 ID, 重要欄位指紋]。舊資料不補猜身分。
  function createList(enabled) {
    const ids = new Set(), quantities = new Map(), unavailable = new Map()
    const key = 'chia-lin.preview.inquiry.v2'
    const legacy = 'chia-lin.preview.inquiry.v1'
    const persist = enabled && window === window.parent
    const limits = window.ChiaWP.preview?.limits || {items:50,qty:9999}
    const qty = n => Number.isInteger(n) && n >= 1 && n <= limits.qty ? n : 1
    const validCode = code => typeof code === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/.test(code)
    const validIdentity = (id, version) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(id) &&
      typeof version === 'string' && /^[a-f0-9]{32}$/.test(version)
    function add(id) {
      if (ids.has(id)) return false
      const p = items[id]
      if (!p || !validCode(p.code) || !validIdentity(p.productId,p.selectionVersion) || byCode.get(p.code) !== p) {
        if (english) popup('Check product code','<p>This product has no unique identifier. Please contact us by phone.</p>')
        else popup('品號待確認','<p>此品項尚無唯一識別碼，請改用電話聯絡。</p>')
        return false
      }
      // 主動從當前目錄重選才可替代失效列，不帶入舊數量。
      for (const [code,row] of unavailable) {
        if (code === p.code || row[2] === p.productId) unavailable.delete(code)
      }
      if (!ids.has(id) && ids.size + unavailable.size >= limits.items) {
        if (english) popup('Inquiry list full','<p>You can select up to '+limits.items+' products. Please remove some products first.</p><button data-list>View inquiry list</button>')
        else popup('詢價清單已滿','<p>一次最多選取 '+limits.items+' 個品項，請先移除部分品項。</p><button data-list>查看詢價清單</button>')
        return false
      }
      if (pendingRemoval?.id === id || ids.size+unavailable.size+1>=limits.items) cancelUndo()
      ids.add(id)
      return true
    }
    function reset() {
      ids.clear()
      quantities.clear()
      unavailable.clear()
    }
    function accept(records) {
      reset()
      const invalid = () => {
        reset()
        unavailable.set('', ['',1,'',''])
      }
      if (!Array.isArray(records) || records.length > limits.items) return invalid()
      const codes = new Set(), products = new Set()
      for (const entry of records) {
        if (!Array.isArray(entry) || entry.length !== 4) return invalid()
        const [code, amount, productId, version] = entry
        if (code === '' && !productId && !version) {
          unavailable.set('', ['',1,'',''])
          continue
        }
        if (!validCode(code) || codes.has(code.toUpperCase()) || products.has(productId)) return invalid()
        codes.add(code.toUpperCase())
        const verified = validIdentity(productId,version) && qty(amount) === amount
        if (verified) products.add(productId)
        const p = byCode.get(code)
        if (!verified || !p || p.productId !== productId || p.selectionVersion !== version) {
          // 缺翻譯時保留原選四欄，切回原語可再核對。舊格式即使再次儲存也不能升格。
          unavailable.set(code,verified ? entry : [code,1,'',''])
          continue
        }
        ids.add(p.id)
        quantities.set(p.id,amount)
      }
    }
    function restore() {
      if (!persist) return
      let saved, old
      try {
        saved = sessionStorage.getItem(key)
        if (saved == null) old = sessionStorage.getItem(legacy)
      } catch { return }
      try {
        if (saved != null) accept(JSON.parse(saved))
        else if (old != null) accept(JSON.parse(old).map(record => [record?.[0],1,'','']))
        else reset()
      } catch { accept(null) }
    }
    function rows() {
      return [...ids].map(id => {
        const p = items[id]
        return [p.code,qty(quantities.get(id)),p.productId,p.selectionVersion]
      }).concat([...unavailable.values()])
    }
    function reconcile() {
      accept(rows())
      save()
    }
    function save() {
      for (const id of quantities.keys()) if (!ids.has(id)) quantities.delete(id)
      if (!persist) return false
      const records = rows()
      try {
        if (records.length) sessionStorage.setItem(key, JSON.stringify(records))
        else sessionStorage.removeItem(key)
        sessionStorage.removeItem(legacy)
        return true
      } catch { return false }
    }
    function clear() {
      cancelUndo()
      reset()
      return save()
    }
    // Only this tab's current page can undo. Save the reduced selection immediately.
    let pendingRemoval
    function cancelUndo() {
      pendingRemoval?.dismiss()
      pendingRemoval = undefined
    }
    function remove(id, dismiss) {
      if (!ids.has(id)) return
      cancelUndo()
      const p = items[id]
      const removed = {id, index:[...ids].indexOf(id), amount:qty(quantities.get(id)),
        code:p.code, productId:p.productId, version:p.selectionVersion, dismiss}
      pendingRemoval = removed
      ids.delete(id)
      save()
      return () => {
        if (pendingRemoval !== removed) return false
        cancelUndo()
        if (ids.has(id) || byCode.get(removed.code)!==p || p.productId!==removed.productId ||
            p.selectionVersion!==removed.version || ids.size+unavailable.size>=limits.items) return false
        const order = [...ids]
        order.splice(removed.index,0,id)
        ids.clear()
        for (const key of order) ids.add(key)
        quantities.set(id,removed.amount)
        save()
        return true
      }
    }
    const params = ['items','item_qty','item_ids','item_versions']
    // These four restricted ASCII fields cannot contain :, & or ,.
    // A fragment is only needed when a tab cannot use its own session.
    const carry = /^#clq=([^&]*)(?:&(.*))?$/
    function transfer(target, needed) {
      if (target.origin !== location.origin) return
      for (const key of params) target.searchParams.delete(key)
      const previous = carry.exec(target.hash)
      if (previous) target.hash = previous[2] || ''
      if (!needed || (!ids.size && !unavailable.size)) return
      const anchor = target.hash.slice(1)
      target.hash = 'clq=' + rows().map(row=>row.join(':')).join(',') + (anchor ? '&'+anchor : '')
    }
    const url = new URL(location.href)
    const query = url.searchParams
    const carried = carry.exec(url.hash)
    const oldLink = params.some(key=>query.has(key))
    if (enabled && carried) {
      const data = carried[1]
      const records = data.length <= 12000 && !oldLink ? data.split(',').map(row=>{
        const parts=row.split(':')
        if(parts.length===4 && /^[1-9]\d{0,3}$/.test(parts[1]))parts[1]=Number(parts[1])
        return parts
      }) : null
      accept(records)
      save()
      if (persist) {
        for (const name of params) query.delete(name)
        url.hash = carried[2] || ''
        history.replaceState(history.state,'',url)
        // replaceState restores the address but does not follow its fragment.
        // Use the original section's scroll margin without adding history.
        if (url.hash) {
          let id = url.hash.slice(1)
          try { id = decodeURIComponent(id) } catch { /* literal fragment */ }
          document.getElementById(id)?.scrollIntoView({block:'start',behavior:'instant'})
        }
      }
    } else if (enabled && oldLink) {
      const [codes, amounts, products, versions] = params.map(key=>query.get(key)?.split(','))
      const aligned = codes && params.every(key=>query.getAll(key).length <= 1) &&
        [amounts,products,versions].every(column=>!column || column.length === codes.length)
      accept(aligned ? codes.map((code,i)=>[code,amounts ? Number(amounts[i]) : 1,products?.[i],versions?.[i]]) : null)
      save()
      if (persist) {
        for (const key of params) query.delete(key)
        history.replaceState(history.state, '', url)
      }
    } else restore()
    return {ids, quantities, unavailable, limits, add, remove, cancelUndo, restore, save, clear, transfer, reconcile}
  }

  // 舊版 JS 仍可依 [名稱, 路徑] 查資料。路徑與照片已是 WP 網址，不再拼原稿目錄。
  window.catalogue = items.map(p => [p.title, p.url])
  window.ChiaDetails = Object.fromEntries(items.map(p => [p.url, p.fields]))
  window.ChiaPacks = Object.fromEntries(items.map(p => [p.url, [p.photo, p.group, p.spec, p.subgroup]]))
  function headerTools(inquiryList, {popup,closeMenus,openList,changed}) {
    const $ = selector => document.querySelector(selector)
    const ui = (zh,en) => english ? en : zh
    const selection = inquiryList.ids
    let searchTerm = ''
    function line(id, remove = false) {
      const product = ChiaCatalog.items[id]
      const row = document.createElement('div')
      const link = document.createElement('a')
      link.href = product.url
      if (ChiaWP.page==='inquiry') {
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
      }
      link.innerHTML = ChiaCatalog.typeset(product.title) + ChiaCatalog.summary(product)
      const button = document.createElement('button')
      button.type = 'button'
      function state() {
        const added = selection.has(id)
        button.textContent = remove ? ui('移除', 'Remove') : added ? ui('已加入詢價', 'Added') : ui('加入詢價', 'Add to list')
        button.setAttribute('aria-label', ChiaCatalog.label(product) + ' ' + button.textContent)
        if (!remove) {
          button.setAttribute('aria-pressed', String(added))
          button.setAttribute('aria-disabled', String(added))
        }
      }
      button.onclick = () => {
        if (remove) return removeItem(id)
        if (addItem(id)) state()
      }
      state()
      row.append(link, button)
      return row
    }
    const listLabel = ui('詢價清單', 'Inquiry list')
    const listDialog = $('#dialogTitle').closest('dialog')
    const added = document.createElement('div')
    added.className = 'quote-added'
    const name = document.createElement('span')
    name.setAttribute('role','status')
    const shortcut = document.createElement('button')
    shortcut.type = 'button'
    added.append(name,shortcut)
    let addedTimer
    function dismissAdded() {
      clearTimeout(addedTimer)
      added.remove()
    }
    function expireAdded() {
      clearTimeout(addedTimer)
      if (!added.matches(':focus-within') && !(matchMedia('(hover:hover)').matches && added.matches(':hover'))) {
        addedTimer = setTimeout(dismissAdded,3500)
      }
    }
    added.onpointerenter = e => { if (e.pointerType==='mouse') clearTimeout(addedTimer) }
    added.onpointerleave = expireAdded
    shortcut.onfocus = () => clearTimeout(addedTimer)
    shortcut.onblur = expireAdded
    shortcut.onclick = () => {
      dismissAdded()
      if (listDialog.open) listDialog.close()
      trigger.focus({preventScroll:true})
      preview(true)
    }
    window.addEventListener('pagehide',dismissAdded)
    listDialog.addEventListener('close',dismissAdded)
    function addItem(id) {
      if (!inquiryList.add(id)) return false
      inquiryList.save()
      changed()
      const host = listDialog.open ? listDialog : document.body
      host.append(added)
      name.textContent = label(items[id])
      name.setAttribute('aria-label',ui('已加入詢價，','Added to inquiry list, ')+name.textContent)
      shortcut.textContent = ui('詢價車','Inquiry')+' ('+selection.size+') →'
      expireAdded()
      return true
    }
    function removeItem(id) {
      const notice = document.createElement('div')
      notice.className = 'quote-undo'
      const message = document.createElement('span')
      message.setAttribute('role','status')
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = ui('復原','Undo')
      notice.append(message,button)
      let expiry
      function place() {
        const host = listDialog.open ? listDialog : document.body
        if (host !== notice.parentNode) host.append(notice)
      }
      const restore = inquiryList.remove(id,()=>{
        clearTimeout(expiry)
        listDialog.removeEventListener('toggle',place)
        notice.remove()
      })
      if (!restore) return
      function refresh() {
        const keepOpen = !panel.hidden
        const scroll = content.scrollTop
        const index = [...content.children].findIndex(row=>row.contains(document.activeElement))
        changed()
        if (keepOpen) {
          preview(true)
          content.scrollTop = scroll
          const next = content.children[Math.min(index,content.children.length-1)]
          if (index>=0) (next?.querySelector('button') || trigger).focus({preventScroll:true})
        }
        if (listDialog.open) {
          if ($('#hits')) search()
          else openList()
        }
      }
      refresh()
      place()
      listDialog.addEventListener('toggle',place)
      message.textContent = ui('已移除「'+label(items[id])+'」','Removed “'+label(items[id])+'”')
      button.onclick = () => {
        if (!restore()) return
        refresh()
        if (listDialog.open && !$('#hits')) listDialog.querySelector('#close').focus({preventScroll:true})
        else document.querySelector('[data-drop="'+id+'"]')?.focus({preventScroll:true})
      }
      expiry = setTimeout(inquiryList.cancelUndo,5000)
    }
    window.addEventListener('pagehide',inquiryList.cancelUndo)
    async function search(adding = false) {
      closeMenus()
      try { await ChiaCatalog.loadSearch() }
      catch { return popup(ui('品名查詢','Product search'),'<p>'+ui('暫時無法讀取品項，請稍後重試。','Please try again later.')+'</p>') }
      inquiryList.reconcile()
      changed()
      const total = ChiaCatalog.search('').length
      popup(adding ? ui('增選產品', 'Add products') : ui('品名查詢', 'Product search'),
        '<label>' + ui('搜尋 ' + total + ' 筆品項', 'Search ' + total + ' products') +
        '<input type="search" placeholder="' + ChiaCatalog.text(ChiaCatalog.hint) + '" autocomplete="off"></label>' +
        '<div class="options"><span role="status" id="hits"></span><button '+(adding?'data-done':'data-list')+'>' +
        (adding ? ui('完成選取', 'Done') : listLabel) + ui('（', ' (') + '<span data-count>' + selection.size + '</span>' + ui('）', ')') +
        '</button></div><div class="results"></div>')
      const field = $('dialog input')
      if (adding) {
        searchTerm = ''
        $('dialog [data-done]').onclick = () => listDialog.close()
      }
      const results = $('dialog .results')
      field.value = searchTerm
      function filter() {
        searchTerm = field.value
        const matches = ChiaCatalog.search(searchTerm)
        results.replaceChildren(...matches.map(p => line(p.id)))
        results.scrollTop = 0
        $('#hits').textContent = matches.length
          ? ui('找到 ' + matches.length + ' 項', matches.length + (matches.length === 1 ? ' result' : ' results'))
          : ui('找不到符合的產品', 'No products found')
      }
      field.oninput = filter
      filter()
      field.focus()
    }

    const trigger = $('#carry')
    const badge = trigger.querySelector('b')
    const panel = $('#quote-preview')
    const content = panel.querySelector('ul')
    let timer, pinned = false
    function hide() {
      clearTimeout(timer)
      pinned = false
      panel.hidden = true
      trigger.setAttribute('aria-expanded','false')
    }
    function update() {
      hide()
      dismissAdded()
      const n = selection.size
      if (n > Number(badge.textContent) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        badge.animate?.([{transform:'scale(1)'},{transform:'scale(1.24)'},{transform:'scale(1)'}],{duration:260,easing:'ease-out'})
      }
      badge.textContent = n || ''
      trigger.setAttribute('aria-label', listLabel + (n ? ' ('+n+')' : ''))
      for (const el of document.querySelectorAll('[data-count]')) {
        el.textContent = el.dataset.count === 'optional' && !n ? '' : n
      }
      content.replaceChildren()
    }
    function preview(pin = false) {
      clearTimeout(timer)
      if (document.querySelector('dialog[open]')) return
      pinned = pinned || pin
      dismissAdded()
      closeMenus()
      const n = selection.size
      panel.querySelector('small').textContent = ui('共 '+n+' 項',n+(n===1?' item':' items'))
      panel.querySelector('p').hidden = !!(n || inquiryList.unavailable.size)
      panel.querySelector('.quote-warning').hidden = !inquiryList.unavailable.size
      content.hidden = !n
      // Only render verified current-language products, and only when previewed.
      if (!content.childElementCount) {
        for (const id of selection) {
          const item = items[id]
          const row = document.createElement('li')
          if (item.photo) {
            const img = new Image()
            img.alt = ''
            img.loading = 'lazy'
            ChiaPhotos.set(img,item.photo,'thumb')
            row.append(img)
          }
          const title = document.createElement('span')
          title.textContent = label(item)
          const remove = document.createElement('button')
          remove.type = 'button'
          remove.textContent = '×'
          remove.setAttribute('aria-label',ui('移除 ','Remove ')+label(item))
          remove.onclick = () => removeItem(id)
          row.append(title,remove)
          content.append(row)
        }
      }
      panel.hidden = false
      trigger.setAttribute('aria-expanded','true')
    }
    trigger.addEventListener('pointerenter', e=>{
      if (e.pointerType!=='mouse' || !desktop.matches) return
      clearTimeout(timer)
      if (panel.hidden) timer = setTimeout(preview,120)
    })
    trigger.addEventListener('click', e=>{
      if (pinned) return hide()
      preview(true)
      if (e.detail===0) focusPanel()
    })
    function focusPanel() {
      panel.querySelector('li button,a')?.focus({preventScroll:true})
    }
    trigger.addEventListener('keydown', e=>{
      if (e.key!=='ArrowDown') return
      e.preventDefault()
      preview(true)
      focusPanel()
    })
    panel.addEventListener('pointerenter',()=>clearTimeout(timer))
    for (const el of [trigger,panel]) el.addEventListener('pointerleave',()=>{
      clearTimeout(timer)
      if (!pinned && !panel.contains(document.activeElement)) timer = setTimeout(hide,180)
    })
    $('#browse')?.addEventListener('pointerenter',hide)
    document.addEventListener('focusin',e=>{
      if (!panel.contains(e.target) && !trigger.contains(e.target)) hide()
    })
    document.addEventListener('keydown',e=>{
      if (e.key==='Escape' && !panel.hidden) {
        if (panel.contains(document.activeElement)) trigger.focus()
        hide()
      }
    })
    document.addEventListener('click',e=>{
      if (e.target.closest('[data-list]')) dismissAdded()
      if (trigger.contains(e.target) || (panel.contains(e.target) && !e.target.closest('a'))) return
      hide()
    },true)
    window.addEventListener('pagehide',hide)
    desktop.addEventListener('change', () => {
      hide()
      for (const input of document.querySelectorAll('#query, dialog input[type="search"]')) {
        input.placeholder = ChiaCatalog.hint
      }
    })
    update()
    return {update,search,line,removeItem,addItem}
  }
  window.ChiaCatalog = {groups, items, byCode, featured, duplicates,
    get hint() { return desktop?.matches ? hint : shortHint },
    search, loadSearch, label, copyLine, summary, text, typeset, formatSpec, createList, headerTools}
})()
