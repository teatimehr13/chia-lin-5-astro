// The 1.8 editor fetches a fresh token after CONFLICT without replacing dirty
// fields. A reload is the only way out of that state. A business error such as
// TOPIC_UNAVAILABLE can be corrected in place without changing the token.
const stopCodes = new Set(['CONFLICT', 'LIST_CONFLICT', 'ENTRY_LOCKED', 'REVISION_REQUIRED', 'EDITOR_UNAVAILABLE'])
const button = (action, label, run) => {
  const node = document.createElement('button')
  node.type = 'button'
  node.dataset.clAction = action
  node.textContent = label
  node.onclick = run
  return node
}

export function guardConflicts(form, id, collection = 'products', onSnapshot) {
  const endpoint = location.origin + '/_emdash/api/content/' + collection + '/' + id
  const original = window.fetch
  const events = new AbortController()
  const options = { capture: true, signal: events.signal }
  let snapshot, alert, dialog, bar, label, discard

  function render() {
    // Products use the native publishing panel as the only discard entry.
    if (collection === 'products') return
    if (!bar) {
      bar = document.createElement('div')
      bar.dataset.clVersion = ''
      label = document.createElement('span')
      discard = button('review-discard', '核對並捨棄草稿', review)
      bar.append(label, discard)
    }
    const fields = form.querySelector('[data-editorial-field]')?.parentElement
    if (fields && bar.parentElement !== fields.parentElement)
      (form.querySelector('[data-cl-translation], [data-cl-sections]') ?? fields).before(bar)
    label.textContent = snapshot ? '載入版本 ' + snapshot.item.version : alert ? '無法核對版本' : '正在核對版本…'
    discard.hidden = !snapshot?.item.liveRevisionId || !snapshot?.item.draftRevisionId
    discard.disabled = !!alert
  }
  function pause(code) {
    if (events.signal.aborted || alert) return
    dialog?.close()
    alert = document.createElement('aside')
    alert.dataset.clConflict = code
    alert.role = 'alert'
    alert.tabIndex = -1
    const message = document.createElement('p')
    message.textContent = code === 'ENTRY_LOCKED'
      ? '其他人已接手。請複製未存文字，重新載入並確認編輯權。'
      : code === 'RESULT_UNKNOWN'
      ? '寫入結果未確認，內容可能已發布。本頁已暫停操作。請先複製未存文字，核對正式頁與草稿，再決定是否重試。'
      : code === 'AUTH_REQUIRED'
      ? '登入已失效。請複製未存文字，重新登入後再核對最新內容。'
      : code === 'REFERENCE_DIVERGED'
      ? '關聯與正式稿不符，已暫停操作。請管理員先核對原稿和公開頁。請勿直接捨棄或重送。'
      : '版本已變更或無法確認，「仍要儲存」、發布和捨棄已停用。請複製未存文字，再重新載入新版逐欄核對。'
    alert.append(message, button('reload', '重新載入新版', () => {
      if (window.confirm('重新載入會清除本頁未存的內容。已複製要保留的文字，並準備重新核對嗎？')) location.reload()
    }))
    document.body.append(alert)
    render()
    if (!snapshot) onSnapshot?.(undefined)
  }
  function stop(event) {
    event.preventDefault()
    event.stopImmediatePropagation()
    alert?.focus({ preventScroll: true })
  }
  window.addEventListener('keydown', event => {
    if (alert && (event.ctrlKey || event.metaKey) &&
        (event.code === 'KeyS' || event.key.toLowerCase() === 's')) stop(event)
  }, options)
  form.addEventListener('submit', event => { if (alert) stop(event) }, options)
  form.addEventListener('click', event => {
    const trigger = event.target.closest('button')
    if (!trigger) return
    if (alert && trigger.closest('[data-emdash-editor-canvas] fieldset > [role="alert"]')) stop(event)
    // The native action needs the reviewed token from this editor.
    if (['捨棄變更', 'Discard changes'].includes(trigger.textContent.trim())) {
      stop(event)
      if (snapshot?.item.liveRevisionId && snapshot.item.draftRevisionId) review()
    }
  }, options)

  function review() {
    if (alert || !snapshot || dialog?.open) return
    // Capture the displayed draft before opening the confirmation. Even if
    // autosave wins while it is open, this decision cannot follow the new rev.
    const { item, _rev } = snapshot
    const box = dialog = document.createElement('dialog')
    box.dataset.clDiscard = ''
    box.setAttribute('aria-label', '核對並捨棄草稿')
    const heading = document.createElement('h2')
    heading.textContent = '捨棄第 ' + item.version + ' 版草稿？'
    const notice = document.createElement('p')
    notice.textContent = (item.data.title_zh || item.slug) + '。將恢復已發布版本，未儲存的內容也會清除。'
    const body = document.createElement('div')
    const references = { categories: '藥品分類', parent: '上層分類', related: '相關商品', featured: '首頁精選' }
    const lines = ['草稿網址代稱　' + (item.slug || '未設定')]
    for (const [key, value] of Object.entries(item.data)) {
      if (collection === 'products' && key === 'categories') continue
      if (Object.hasOwn(references, key) && Array.isArray(value)) {
        const names = value.map(group => {
          const choice = form.querySelector('[data-cl-group="' + CSS.escape(group) + '"]')
          return choice?.dataset.clLabel || group
        })
        lines.push(references[key] + '　' + (names.join('、') || '未選取'))
        continue
      }
      if (JSON.stringify(item.liveData?.[key]) === JSON.stringify(value)) continue
      const field = form.querySelector('[data-editorial-field="' + CSS.escape(key) + '"] label')
      const name = field?.textContent.trim() || key
      const text = value == null || value === '' ? '留空' :
        typeof value === 'object' ? value.filename || '請回編輯頁核對詳細內容' : String(value)
      lines.push(name + '　' + text)
    }
    for (const [key, list] of Object.entries(item.references ?? {})) {
      const titles = list.children.map(child => child.title || child.slug).join('、')
      lines.push((references[key] || key) + '　' + (titles || '未選取') + (list.nextCursor ? '…' : ''))
    }
    body.textContent = '本次捨棄包含所有欄位和關聯。以下為草稿摘要。\n' + lines.join('\n')
    const cancel = button('cancel-discard', '取消', () => box.close())
    const confirm = button('confirm-discard', '捨棄這一版', async () => {
      if (alert || confirm.disabled) return
      if (snapshot._rev !== _rev) {
        box.close()
        return pause('CONFLICT')
      }
      confirm.disabled = cancel.disabled = true
      try {
        const response = await window.fetch(endpoint + '/discard-draft', {
          method: 'POST', signal: events.signal,
          headers: { 'Content-Type': 'application/json', 'X-EmDash-Request': '1' },
          body: JSON.stringify({ _rev })
        })
        const result = await response.json()
        if (!response.ok || !result.success) throw Error(result.error?.message || '未能捨棄草稿。')
        box.close()
        location.reload()
      } catch (error) {
        notice.textContent = error.message
        cancel.disabled = false
      }
    })
    box.oncancel = event => { if (cancel.disabled) event.preventDefault() }
    box.onclose = () => box.remove()
    box.append(heading, notice, body, cancel, confirm)
    document.body.append(box)
    box.showModal()
  }

  function valid(data) {
    return typeof data?._rev === 'string' && data._rev.trim() && data.item?.id === id &&
      Number.isSafeInteger(data.item.version)
  }
  function accept(data) {
    snapshot = data
    render()
    onSnapshot?.(data.item)
  }
  // One explicit read for this mounted entry and its translation panel.
  // Never adopt a native background refetch, including conflict recovery.
  async function readInitial() {
    try {
      const response = await original.call(window, endpoint, {
        signal: AbortSignal.any([events.signal, AbortSignal.timeout(30000)]),
        cache: 'no-store', headers: { 'X-EmDash-Request': '1' }
      })
      if (events.signal.aborted) return
      const result = await response.json()
      if (events.signal.aborted) return
      if (response.ok && result.success && valid(result.data)) accept(result.data)
      else pause(response.status === 401 ? 'AUTH_REQUIRED' : 'EDITOR_UNAVAILABLE')
    } catch { pause('EDITOR_UNAVAILABLE') }
  }
  async function guarded(input, init) {
    const method = (init?.method ?? input?.method ?? 'GET').toUpperCase()
    if (method !== 'PUT' && method !== 'POST') return original.call(window, input, init)
    const url = new URL(input?.url ?? input, location.href)
    const key = url.origin + url.pathname.replace(/\/+$/, '')
    const write = method === 'PUT' && key === endpoint ||
      method === 'POST' && ['publish', 'unpublish', 'discard-draft'].some(action => key === endpoint + '/' + action)
    if (!write) return original.call(window, input, init)
    // A new draft may expose Publish before the mount read has settled.
    // Compare the supplied token. Never add or replace it here.
    let body
    try { body = typeof init?.body === 'string' && JSON.parse(init.body) }
    catch { pause('EDITOR_UNAVAILABLE') }
    if (!snapshot) await initialRead
    if (!snapshot || snapshot._rev !== body?._rev) pause('CONFLICT')
    if (alert || events.signal.aborted) throw Error('已暫停儲存，請重新核對新版。')
    const headers = new Headers(init.headers ?? input.headers)
    headers.set('X-ChiaLin-Editor', 'reviewed')
    init = { ...init, headers }
    // A full form PUT must not stage the pre-edit snapshot of native terms.
    if (collection === 'products' && method === 'PUT' && Object.hasOwn(body.data ?? {}, 'categories')) {
      delete body.data.categories
      init.body = JSON.stringify(body)
    }
    const reviewed = snapshot
    const response = await original.call(window, input, init).catch(error => {
      pause('RESULT_UNKNOWN')
      throw error
    })
    if (events.signal.aborted) return response
    const result = await response.clone().json().catch(() => null)
    if (events.signal.aborted || alert) return response
    if (response.ok && result?.success && valid(result.data)) {
      // The REST handler rereads after writing. A second version advance
      // belongs to another operation and must not feed a chained publish.
      const advance = result.data.item.version - reviewed.item.version
      if (snapshot !== reviewed || advance < 0 || advance > 1) pause('CONFLICT')
      else accept(result.data)
    } else if (response.status >= 500 || response.ok) pause('RESULT_UNKNOWN')
    else if (response.status === 401) pause('AUTH_REQUIRED')
    else if (result?.error?.code === 'REFERENCE_DIVERGED') pause('REFERENCE_DIVERGED')
    else if (stopCodes.has(result?.error?.code)) pause(result.error.code)
    return response
  }
  window.fetch = guarded
  render()
  const initialRead = readInitial()
  return () => {
    events.abort()
    dialog?.remove()
    alert?.remove()
    bar?.remove()
    if (window.fetch === guarded) window.fetch = original
  }
}
