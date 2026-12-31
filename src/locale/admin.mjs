import { translationStatus } from './status.mjs'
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
  data.english_enabled = form.querySelector('#field-english_enabled')?.getAttribute('aria-checked') === 'true'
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

function showStatus(panel, summary, form) {
  const {state,type,name,review,notice,visible,needed,required,optional} = summary
  const block = element('div','',panel)
  block.dataset.clLocale = type
  block.dataset.state = state
  element('strong',name+'英文版 · '+state,block)
  if (notice) element('p',notice+' 中文可照常發布。',block).role = 'alert'
  else if (!visible) element('span','英文'+name+'不顯示，中文可照常發布。',block)
  if (review) element('p',review,block)
  const list = (title, fields, parent) => {
    const line = element('div',title,parent)
    for (const {key,label} of fields) {
      const button = element('button',label,line)
      button.type = 'button'
      button.dataset.clField = key
      button.onclick = () => revealField(form,key)
    }
  }
  if (needed.length) list('英文必填待補',needed,block)
  if (required.length > 1 || optional.length) {
    const details = element('details','',block)
    element('summary','查看必填欄位'+(optional.length ? '及 '+optional.length+' 項未填選填欄位' : ''),details)
    list('英文必填',required,details)
    if (optional.length) list('選填，不影響顯示',optional,details)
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
  let draft, live, error = '', last = '', frame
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
    const statuses = translationStatus(collection,comparison(entry,native ? snapshot.fields : readForm(form)),live)
    const key = JSON.stringify([error, statuses], (k,v) => ['chinese','english','previous'].includes(k) ? undefined : v)
    if (last !== key) {
      last = key
      panel.replaceChildren()
      if (error) element('p',error,panel).role = 'alert'
      for (const status of statuses) showStatus(panel,status,form)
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
      panel.scrollIntoView({block:'center'})
      panel.focus({preventScroll:true})
    },
    compare(item) {
      entry = item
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
