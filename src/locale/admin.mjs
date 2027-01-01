import { translationStatus, withEditorEnglish } from './status.mjs'
import './admin.css'

// Work with the native controls in all tabs, including the hidden ones.
// A rich-text editor's textContent matches the plain text in its Portable Text.
function readForm(form) {
  const data = {}
  for (const control of form.querySelectorAll('input[id^="field-"],textarea[id^="field-"]')) {
    const name = control.id.slice(6)
    if (!/_(en|zh)$/.test(name) && name !== 'address') continue
    const [key,index,property] = name.split('.')
    if (property) {
      if (!['slides','services','regions'].includes(key) || !/^\d+$/.test(index)) continue
      const rows = data[key] ??= []
      const row = rows[index] ??= {}
      row[property] = control.value
    } else data[key] = control.value
  }
  for (const editor of form.querySelectorAll('[data-editorial-field] .ProseMirror')) {
    data[editor.closest('[data-editorial-field]').dataset.editorialField] = editor.textContent
  }
  return data
}
function element(tag, text, parent) {
  const node = document.createElement(tag)
  node.textContent = text
  parent?.append(node)
  return node
}

// Scroll the actual input, or the paragraph containing the current selection.
// A whole repeater or a long ProseMirror document can span several screens.
function focusField(input,row) {
  if (!input) return row?.scrollIntoView({block:'center'})
  input.focus({preventScroll:true})
  const reveal=()=>{
    if (!input.isConnected || document.activeElement!==input) return
    const selection=input.isContentEditable && window.getSelection()
    const range=selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null
    let target=input
    if (range && input.contains(range.startContainer)) {
      range.collapse(true)
      const start=range.startContainer
      target=start.nodeType===Node.TEXT_NODE ? start.parentElement : start
      if (target===input) target=input.children[range.startOffset] ?? input.firstElementChild ?? input
    }
    target.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})
    // When even one paragraph is taller than the canvas, center the caret.
    const canvas=input.closest('[data-emdash-editor-canvas]')
    const caret=range?.getBoundingClientRect()
    if (canvas && caret?.height) {
      const bounds=canvas.getBoundingClientRect()
      canvas.scrollTop+=caret.top+caret.height/2-(bounds.top+bounds.bottom)/2
    }
  }
  reveal()
  requestAnimationFrame(reveal)
}

export function revealField(form,key) {
  if (!/^[a-z_]+(?:\.\d+\.[a-z_]+)?$/.test(key)) return
  const [name,index] = key.split('.')
  const row = form.querySelector('[data-editorial-field="'+name+'"]')
  if (!row) return
  row.dispatchEvent(new CustomEvent('cl-reveal-field',{bubbles:true,detail:key}))
  // EmDash unmounts folded rows. Bilingual pages open the requested row
  // while switching tabs, so only expand it here in other editors.
  const header = row.querySelectorAll('svg.cursor-grab')[Number(index)]?.parentElement
  if (!form.dataset.clLang && header && !header.nextElementSibling) header.click()
  const focus=()=>{
    if (!row.isConnected) return
    const target=row.querySelector('[id="field-'+key+'"]')
    const input=row.querySelector('.ProseMirror[contenteditable="true"]') ??
      target?.querySelector('button:not([disabled])') ?? target
    focusField(input,header||row)
  }
  if (index===undefined) focus()
  else requestAnimationFrame(()=>requestAnimationFrame(focus))
}

function jump(parent, form, key, title='前往填寫') {
  const button = element('button',title,parent)
  button.type = 'button'
  button.dataset.clField = key
  button.onclick = () => revealField(form,key)
}

function showStatus(panel, summary, form) {
  const {state,type,review,notice,needed,changed,quiet} = summary
  const block = element('div','',panel)
  block.dataset.clLocale = type
  block.dataset.state = state
  block.hidden = quiet || (!notice && !review && !needed.length)
  if (block.hidden) return
  if (needed.length) {
    const [first,...more] = needed
    const title = ['title_en','privacy_title_en','heading_en'].includes(first.key) && !more.length
    element('strong',title ? '英文標題尚未填寫' : '英文內容尚未填寫，目前只會顯示中文版。',block)
    const line=element('div',title ? '填寫後才會顯示英文版，中文版不受影響。' : '缺少'+first.label,block)
    jump(line,form,first.key)
    for (const {label,key} of more) jump(element('div','缺少'+label,block),form,key)
  }
  if (notice) element('p',notice+' 中文版不受影響。',block).role='alert'
  if (review) {
    const line=element('p',review,block)
    if (state==='待重新確認') for (const {key,label} of changed) jump(line,form,key,label)
    if (state==='未啟用英文') jump(line,form,'title_en','前往確認')
  }
}

// The 1.8 editor's publish confirmation is rendered in a portal. Match the
// localized action to the trigger instead of hardcoding a particular language.
function confirmation(form) {
  const body = document.querySelector('[data-emdash-confirm-body]')
  const action = body?.closest('[role="dialog"]')?.querySelector('[data-confirm-action]')
  if (!action) return
  for (const button of form.querySelectorAll('button[aria-label][aria-expanded="true"]')) {
    const label = button.getAttribute('aria-label')
    if (label && action.textContent.trim().startsWith(label)) return body
  }
}

export function mountTranslations(form, collection, comparison = (_entry,fields)=>fields) {
  let entry
  const events = new AbortController()
  const panel = element('aside','')
  panel.dataset.clTranslation = ''
  panel.setAttribute('aria-label','英文翻譯狀態')
  panel.setAttribute('aria-live','polite')
  const warning = element('p','')
  warning.dataset.clPublishWarning = ''
  warning.role = 'alert'
  let draft, live, error = '', last = '', frame, missing = []
  panel.tabIndex = -1
  function refresh() {
    const holder = form.querySelector('[data-editorial-field]')?.parentElement
    if (!holder || events.signal.aborted) return
    if (panel.parentElement !== holder.parentElement)
      (form.querySelector('[data-cl-sections]') ?? holder).before(panel)
    // The official sidebar is absent for new entries and may be hidden.
    const snapshot = draft?.get()
    const native = snapshot?.revision && !snapshot.readOnly
    panel.dataset.source = native ? 'editorDraft' : 'form'
    const data = native ? snapshot.fields : readForm(form)
    const fields = comparison(entry,withEditorEnglish(collection,data,entry?.data,live))
    const statuses = translationStatus(collection,fields,live)
    missing = missing.filter(path=>{
      const value = path.split('.').reduce((object,part)=>object?.[part],data)
      if (value || value===0 || value===false) return false
      if (!native) {
        const input=form.querySelector('[id="field-'+CSS.escape(path)+'"]')
        if (input?.value || input?.querySelector('img')) return false
      }
      return true
    })
    const key = JSON.stringify([error, missing, statuses], (k,v) => ['chinese','english','previous'].includes(k) ? undefined : v)
    if (last !== key) {
      last = key
      panel.replaceChildren()
      if (error) element('p',error,panel).role = 'alert'
      if (missing.length) {
        const line=element('p','尚有必填欄位未填寫，請填寫後再儲存。',panel)
        line.role='alert'
        jump(line,form,missing[0])
      }
      for (const status of statuses) showStatus(panel,status,form)
      panel.hidden=!panel.querySelector(':scope > :not([hidden])')
    }
    const prompt = [error,...statuses.flatMap(s=>[s.notice,s.review])].filter(Boolean).join(' ')
    const dialog = prompt && confirmation(form)
    if (!dialog) warning.remove()
    else {
      if (warning.textContent !== prompt) warning.textContent = prompt
      if (warning.parentElement !== dialog) dialog.prepend(warning)
    }
  }
  const queue = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(refresh)
  }
  form.addEventListener('input',queue,{signal:events.signal})
  form.addEventListener('invalid',event=>{
    if (!event.target.validity?.valueMissing || !event.target.id.startsWith('field-')) return
    const field=event.target.id.slice(6)
    if (!missing.includes(field)) missing.push(field)
    queue()
  },{signal:events.signal,capture:true})
  refresh()
  return {
    queue,
    connect(editorDraft) {
      draft = editorDraft
      queue()
      return () => { if (draft === editorDraft) { draft = null; queue() } }
    },
    review() {
      refresh()
      if (panel.hidden) return
      panel.scrollIntoView({block:'center'})
      panel.focus({preventScroll:true})
    },
    validation(problem) {
      if (problem?.code!=='VALIDATION_ERROR') return
      const issues=problem.details?.issues ?? []
      missing=issues.filter(issue=>issue.code==='required' && typeof issue.path==='string').map(issue=>issue.path)
      const key=issues[0]?.path
      refresh()
      if (typeof key==='string' && !key.startsWith('gallery.')) requestAnimationFrame(()=>{
        if (!events.signal.aborted) revealField(form,key)
      })
    },
    compare(item) {
      entry = item
      missing = []
      live = item?.status === 'published' ? comparison(item,item.liveData ?? item.data) : null
      error = item ? '' : '無法比對已發布版本，發布前請確認英文是否會下架。'
      panel.dataset.compared = String(!error)
      refresh()
    },
    dispose() {
      events.abort()
      cancelAnimationFrame(frame)
      warning.remove()
      panel.remove()
    }
  }
}
