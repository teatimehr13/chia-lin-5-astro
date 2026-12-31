'use strict'

// 清單可隨分頁還原。聯絡資料只在明確提交時 POST，不進網址或瀏覽器儲存區。
const inquiryView = (() => {
  const root = $('#inquiry')
  const form = $('#request')
  const rows = $('#iq-rows')
  const more = $('#iq-expand')
  const missing = $('#iq-unavailable')
  const status = $('#iq-status')
  const output = $('#iq-preview')
  const submit = form.querySelector('[type=submit]')
  const simulate = $('#iq-simulate')
  const live = form.dataset.mode === 'live'
  const challenge = $('#iq-challenge')
  const { quantities, unavailable, limits } = inquiryList
  const { text } = ChiaCatalog
  const field = name => form.elements.namedItem(name)
  const en = ChiaWP.catalog.lang === 'en'
  const t = (zh, english) => en ? english : zh
  const splitLayout = matchMedia('(min-width: 961px)')
  splitLayout.addEventListener('change',showRows)
  let expanded = false
  let pending = null
  let ready = false
  let sending = false
  let widget
  let token = live && !challenge ? 'access' : ''
  const omit = $('#iq-omit')
  function updatePurpose() {
    const hasList = !!(choices.size || unavailable.size)
    $('#iq-omit-label').hidden = !hasList
    const products = hasList && !omit.checked
    submit.querySelector('span').textContent = live
      ? products ? t('送出詢價','Send inquiry') : t('送出留言','Send message')
      : products ? t('預覽詢價', 'Preview inquiry') : t('預覽留言', 'Preview message')
    field('message').placeholder = products
      ? t('請說明您需要的規格或詢價需求。','Tell us which specifications or quantities you need.')
      : t('請描述您的問題或合作需求。','Tell us how we can help.')
  }
  omit.onchange = updatePurpose

  function actions() {
    const busy = !ready || sending || Boolean(pending) || form.dataset.mode === 'closed'
    submit.disabled = busy || (live && field('consent').checked && !token)
    if (simulate) simulate.disabled = busy
  }

  // Load the official widget only after consent and only on the configured HTTPS site.
  if (live && challenge) {
    const problem = () => {
      token = ''
      actions()
      feedback(t('驗證無法完成，請重新勾選同意或改用電話。', 'Verification unavailable. Check the consent box again or call us.'), true)
    }
    function renderChallenge() {
      if (!field('consent').checked || widget != null) return
      challenge.hidden = false
      widget = window.turnstile.render(challenge, {
        sitekey: challenge.dataset.key, action: 'inquiry', size: challenge.clientWidth < 300 ? 'compact' : 'flexible',
        callback: value => { token = value; actions() },
        'expired-callback': () => { token = ''; actions() },
        'error-callback': problem
      })
    }
    field('consent').addEventListener('change', () => {
      token = ''
      if (widget != null) window.turnstile.remove(widget)
      widget = undefined
      challenge.hidden = true
      actions()
      if (!field('consent').checked) return
      if (window.turnstile) return renderChallenge()
      const script = document.createElement('script')
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
      script.onload = renderChallenge
      script.onerror = problem
      document.head.append(script)
    })
  }

  function resetPreview() {
    pending?.abort()
    pending = null
    actions()
    output.replaceChildren()
    output.hidden = true
    status.hidden = true
    status.classList.remove('invalid')
  }
  function feedback(message, invalid = false) {
    status.hidden = false
    status.classList.toggle('invalid', invalid)
    status.textContent = message
  }
  function showRows() {
    const limit = splitLayout.matches ? Infinity : 3
    if (choices.size <= 3) expanded = false
    Array.from(rows.children).forEach((li, i) => li.hidden = !expanded && i >= limit)
    more.hidden = choices.size <= limit
    more.setAttribute('aria-expanded', expanded)
    more.textContent = expanded ? t('收合品項', 'Show less') : t('顯示全部 ' + choices.size + ' 項', 'Show all (' + choices.size + ')')
  }
  function renderItems() {
    ready = true
    resetPreview()
    const hasList = !!(choices.size || unavailable.size)
    $('#iq-empty').hidden = hasList
    $('#iq-items .iq-heading .iq-add').hidden = !hasList
    rows.hidden = !choices.size
    updatePurpose()
    $('#iq-clear').hidden = !choices.size
    $('#iq-count').textContent = choices.size ? t('共 ' + choices.size + ' 項', '(' + choices.size + ')') : ''
    rows.innerHTML = [...choices].map(id => {
      const p = items[id]
      const name = text(ChiaCatalog.label(p))
      const qty = t('數量', 'Qty')
      const image = p.photo ? ChiaPhotos.tag(p.photo,'thumb','') : '<span></span>'
      return '<li>' + image +
        '<a href="' + text(p.url) + '" class="iq-description" target="_blank" rel="noopener noreferrer">' + typeset(p.title) + ChiaCatalog.summary(p) + '</a>' +
        '<label>' + qty + '<input type="number" min="1" max="' + limits.qty + '" inputmode="numeric" data-qty="' + id +
        '" value="' + (quantities.get(id) || 1) + '" aria-label="' + name + ' ' + qty + '"></label>' +
        '<button type="button" data-drop="' + id + '" aria-label="' + t('移除 ', 'Remove ') + name + '">' + icon('x') + '</button></li>'
    }).join('')
    drawIcons(rows)
    showRows()
    missing.hidden = !unavailable.size
    if (unavailable.size) {
      missing.textContent = t('無法核對原選品項。請切回原語言確認，或移除後從目錄重新選擇。',
        'We could not verify your original selection. Switch back to the original language or remove these items and select them again.') +
        ' ' + [...unavailable.keys()].filter(Boolean).join(', ') + ' '
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.textContent = t('移除缺少的品項', 'Remove unavailable products')
      remove.onclick = () => {
        unavailable.clear()
        refreshPicks()
        renderItems()
        field('company').focus()
      }
      missing.append(remove)
    }
  }
  function setQuantity(input) {
    const qty = Math.min(limits.qty, Math.max(1, Math.floor(input.valueAsNumber) || 1))
    input.value = qty
    quantities.set(Number(input.dataset.qty), qty)
  }
  rows.oninput = event => {
    const input = event.target
    if (input.value && input.validity.valid) {
      quantities.set(Number(input.dataset.qty), input.valueAsNumber)
      inquiryList.save()
    }
  }
  rows.onchange = event => {
    setQuantity(event.target)
    inquiryList.save()
  }
  more.onclick = () => { expanded = !expanded; showRows() }
  rows.onclick = event => {
    const btn = event.target.closest('[data-drop]')
    if (!btn) return
    const id = Number(btn.dataset.drop)
    const index = [...choices].indexOf(id)
    headerTools.removeItem(id)
    const buttons = $$('#iq-rows li:not([hidden]) button')
    const next = buttons[index] || buttons.at(-1) || field('company')
    next.focus({ preventScroll: true })
  }
  $('#iq-clear').onclick = () => {
    if (!window.confirm(t('確定要清空詢價清單嗎？', 'Clear all products from your inquiry list?'))) return
    inquiryList.clear()
    omit.checked = false
    refreshPicks()
    renderItems()
    field('company').focus()
  }

  // 選品由伺服器核對。預覽聯絡資料只在分頁組合，LINE 僅提醒查信。
  const labels = { company: '單位名稱', name: '姓名', phone: '聯絡電話', email: 'Email', message: '留言內容' }
  function element(tag, content) {
    const el = document.createElement(tag)
    if (content !== undefined) el.textContent = content
    return el
  }
  function notification(channel, checked) {
    const line = channel === 'LINE'
    const preview = element('details')
    preview.id = line ? 'iq-line' : 'iq-email'
    const summary = element('summary', channel + t(' 通知預覽', ' preview in Chinese'))
    const card = element('div')
    card.className = 'iq-card'
    card.lang = 'zh-TW'
    const subject = checked.length ? '商品詢價通知' : '一般聯絡通知'
    const count = checked.length ? '共 ' + checked.length + ' 項' : ''
    const heading = element('strong')
    heading.append(element('small', '嘉林藥品'), subject)
    const fields = element('dl')
    function add(label, value) {
      const content = element('dd')
      content.append(value)
      fields.append(element('dt', label), content)
    }
    if (line) {
      add('提醒', (count ? count + '。' : '') + '請查收公司信箱。')
      add('受理編號', '受理後產生')
    } else {
      add('Reply-To', field('email').value.trim())
      add('表單語言', (en ? 'English' : '繁體中文') + '　已同意聯絡用途')
      for (const key of ['company','name','phone','email']) {
        const value = field(key).value.trim() || '—'
        add(labels[key], key === 'phone' ? value.normalize('NFKC') : value)
      }
      if (checked.length) {
        const list = element('ol')
        for (const row of checked) list.append(element('li', row.notification.replace(/\s+/g, ' ') + ' × ' + row.qty))
        add('詢價品項', list)
      }
      add(labels.message, field('message').value.trim())
    }
    card.append(heading, fields, element('small', line ? 'Email 受理後才會提醒，僅含類型、編號及品項數。' : '直接回覆此信即可聯絡填表人。'))
    preview.append(summary, card)
    return preview
  }

  const errors = {
    name: t('請填寫姓名。', 'Please fill in this field.'),
    phone: t('請填寫有效的聯絡電話，可加區碼或分機。', 'Please enter a valid phone number. An extension is optional.'),
    email: t('請填寫有效的電子信箱。', 'Please enter a valid email, e.g. name@example.com.'),
    message: t('請填寫留言及問題。', 'Please fill in this field.'),
    consent: t('請先同意資料使用說明。', 'Please agree to the use of your information.')
  }
  function invalid(input) {
    const value = input.value.normalize('NFKC').trim()
    if (!value || !input.validity.valid) return true
    if (input.name === 'email') return !/^[a-zA-Z0-9_+%-]+(?:\.[a-zA-Z0-9_+%-]+)*@[^\s@]+\.[^\s@]+$/.test(value)
    if (input.name === 'phone') {
      const number = value.replace(/\s*(?:分機|#|ext\.?|x)\s*\d+$/i, '').replace(/[\s().-]/g, '')
      return !/^\+?\d{6,15}$/.test(number)
    }
    return false
  }
  form.oninput = event => {
    resetPreview()
    event.target.removeAttribute('aria-invalid')
  }
  if (simulate) simulate.onclick = () => processForm(true)
  form.onsubmit = event => {
    event.preventDefault()
    processForm(live)
  }
  async function processForm(send) {
    if (!ready || sending || pending || form.dataset.mode === 'closed') return
    resetPreview()
    rows.querySelectorAll('input').forEach(setQuantity)
    inquiryList.save()
    if (!omit.checked && unavailable.size) {
      missing.querySelector('button').focus()
      return
    }
    if (field('website').value) {
      feedback(t('驗證未通過，請再試一次。', 'Verification failed. Please try again.'), true)
      return
    }
    const invalidFields = Object.keys(errors).map(field).filter(invalid)
    if (invalidFields.length) {
      for (const input of invalidFields) input.setAttribute('aria-invalid', 'true')
      const first = invalidFields[0]
      feedback(errors[first.name], true)
      first.focus()
      first.setCustomValidity(errors[first.name])
      first.reportValidity()
      first.setCustomValidity('')
      return
    }

    inquiryList.cancelUndo()
    const task = pending = new AbortController()
    actions()
    feedback(t('正在核對選取品項…', 'Checking products…'))
    const lines = (omit.checked ? [] : [...choices]).map(id => {
      const { productId, selectionVersion, wpId, code } = items[id]
      return { productId, selectionVersion, wpId, code, qty: quantities.get(id) || 1 }
    })
    if (send) return sendForm(lines, task)
    try {
      const res = await fetch(ChiaWP.preview.url, {
        method: 'POST', mode: 'same-origin', redirect: 'error', credentials: 'omit', referrerPolicy: 'origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nonce: ChiaWP.preview.nonce, lang: ChiaWP.catalog.lang, consent: field('consent').checked, website: '', items: lines }),
        signal: AbortSignal.any([task.signal, AbortSignal.timeout(15000)])
      })
      const result = await res.json()
      if (task.signal.aborted) return
      if (!res.ok || result.success !== true || !Array.isArray(result.data) || result.data.length !== lines.length ||
          !result.data.every((row, index) => {
            const line = lines[index]
            const p = ChiaCatalog.byCode.get(line.code)
            return row.productId === line.productId && row.selectionVersion === line.selectionVersion &&
              row.code === line.code && row.wpId === line.wpId && row.qty === line.qty &&
              row.spec === p.spec.trim() && row.title.trim().replace(/\s+/g, ' ') === p.title && !!row.notification
          })) throw new Error()
      output.replaceChildren(notification('Email', result.data))
      if (form.dataset.line !== 'off') output.append(notification('LINE', result.data))
      output.hidden = false
      feedback(lines.length ? t('已核對 ' + lines.length + ' 個品項。詢價尚未送出。',
        'Checked ' + lines.length + (lines.length === 1 ? ' product.' : ' products.') + ' Nothing was sent.')
        : t('一般聯絡預覽，尚未送出。','General contact preview. Nothing was sent.'))
    } catch {
      if (task.signal.aborted) return
      feedback(t('無法核對品項與數量，請重新整理並重新選擇。尚未送出。',
        'Unable to verify the products and quantities. Please refresh and select them again. Nothing was sent.'), true)
    } finally {
      if (pending === task) {
        pending = null
        actions()
      }
    }
    status.scrollIntoView({ block: 'nearest' })
  }
  function showConfirmation() {
    const template = $('#iq-success')
    template.replaceWith(template.content)
    form.hidden = true
    root.querySelector('.iq-intro').hidden = true
    root.classList.add('is-complete')
    for (const link of $$('a[href="#iq-items"]')) link.href = catalogUrls.inquiry
    const heading = $('#iq-complete h1')
    document.title = heading.textContent + ' ' + document.title
    heading.focus({ preventScroll: true })
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  async function sendForm(lines, task) {
    const prefix = live ? '' : t('本機模擬，未對外發送。', 'Local simulation only. Nothing was sent externally. ')
    const uncertain = t('無法確認是否受理。請保留原內容，稍後以相同內容重試或來電查詢。',
      'We could not confirm acceptance. Keep this page open and retry the same details shortly or call us.')
    const messages = {
      verify: t('請重新驗證後再送出。', 'Please verify again before sending.'),
      stale: t('品項已變動，請重新整理後重選。', 'Products changed. Refresh the page and select them again.'),
      limit: t('送出次數過多，請十分鐘後再試。', 'Too many attempts. Please wait ten minutes.'),
      invalid: t('請檢查聯絡資料與品項。', 'Please check your contact details and products.'),
      failed: t('寄送失敗。請一分鐘後重試或來電聯絡。', 'Email rejected. Retry in one minute or call us.'),
      processing: t('相同內容正在處理，請一分鐘後再確認。', 'Already processing. Check again in one minute.'),
      manual: t('請勿重複送出，請來電提供編號查詢。', 'Please call with the reference below instead of resending.'),
      closed: t('表單暫未開放，請改用電話或信箱。', 'Form unavailable. Please call or email us.')
    }
    const contact = Object.fromEntries(Object.keys(labels).map(key => [key, field(key).value]))
    const controls = [...form.querySelectorAll('button, input:not([type=hidden]), textarea')]
    sending = true
    controls.forEach(el => el.disabled = true)
    feedback(t('正在處理，請勿關閉分頁。', 'Processing. Please keep this page open.'))
    try {
      const res = await fetch('/api/inquiry-send/', {
        method: 'POST', mode: 'same-origin', redirect: 'error', credentials: live && !challenge ? 'same-origin' : 'omit', referrerPolicy: 'origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: lines.length ? 'products' : 'contact', lang: ChiaWP.catalog.lang, items: lines,
          website: field('website').value, consent: field('consent').checked, contact, token: live ? token : 'local-test' }),
        signal: AbortSignal.any([task.signal, AbortSignal.timeout(25000)])
      })
      const result = await res.json()
      const ref = /^CL-\d{8}-\d{3,}$/.test(result.receipt) ? t(' 編號 ', ' Reference ') + result.receipt : ''
      if (res.ok && result.success === true && result.code === 'accepted' && result.mock === !live && ref) {
        if (live) {
          form.reset()
          if (lines.length) {
            inquiryList.clear()
            refreshPicks()
          }
          renderItems()
          field('consent').dispatchEvent(new Event('change'))
          showConfirmation()
        } else feedback(prefix + t('模擬受理成功。', 'Simulation successful.') + ref)
      } else feedback(prefix + (messages[result.code] || uncertain) + ref, true)
    } catch {
      feedback(prefix + uncertain, true)
    } finally {
      sending = false
      pending = null
      controls.forEach(el => el.disabled = false)
      if (live && widget != null) {
        token = ''
        window.turnstile.reset(widget)
      }
      actions()
      if (!form.hidden) status.scrollIntoView({ block: 'nearest' })
    }
  }
  window.addEventListener('pagehide', resetPreview)

  function markContact(active) {
    for (const link of $$('[data-inquiry]')) {
      if (active) link.setAttribute('aria-current', 'page')
      else link.removeAttribute('aria-current')
    }
    if (active) $('#browse')?.removeAttribute('aria-current')
    else $('#browse')?.setAttribute('aria-current', 'page')
  }
  function show(layout) {
    renderItems()
    root.dataset.layout = layout
    root.classList.toggle('iq-side', layout === 'A')
    root.classList.toggle('iq-table', layout === 'C')
    root.hidden = false
    actions()
    markContact(true)
    $('.skip').href = '#inquiry'
    root.focus({ preventScroll: true })
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  function hide() {
    root.hidden = true
    markContact(false)
  }
  return { show, hide, renderItems }
})()
// 53570 changes the browser tab title after its local contact preview starts.
if(ChiaWP.page==='inquiry'&&!catalogEnglish&&document.title==='聯絡我們 – 嘉林藥品')document.title='聯絡我們｜嘉林藥品有限公司'
