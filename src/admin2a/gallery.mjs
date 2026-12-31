// Include standalone photos in the initial native repeater without a write.
export function includeLegacyPhoto(data) {
  const gallery = data.gallery ?? []
  if (!data.photo || !Array.isArray(gallery) || gallery.some(row => row?.photo?.id === data.photo.id)) return false
  data.gallery = [{ photo:data.photo }, ...gallery]
  return true
}

const handles = field => Array.from(field.querySelectorAll('svg.cursor-grab'))
const frame = () => new Promise(resolve => requestAnimationFrame(resolve))

// EmDash 1.8 exposes editorDraft only while the existing-entry sidebar
// is mounted. On /new let the native repeater perform the same drop.
async function moveToFirst(handle, first) {
  const target = first.parentElement.parentElement
  const to = target.getBoundingClientRect()
  const from = handle.parentElement.parentElement.getBoundingClientRect()
  const dy = to.top + to.height / 2 - (from.top + from.height / 2)
  // Keep the pointer clear of the scroll edges even for long albums.
  const y = window.innerHeight / 2
  const send = (target, type, delta) => target.dispatchEvent(new PointerEvent(type, {
    pointerId: 1, isPrimary: true, bubbles: true, cancelable: true, button: 0,
    clientX: from.left + from.width / 2, clientY: y + delta, pointerType: 'mouse'
  }))
  send(handle, 'pointerdown', -dy)
  for (let i = 0; i < 30 && handle.getAttribute('aria-pressed') !== 'true'; i++) await frame()
  send(document, 'pointermove', 0)
  // Commit only after EmDash has displaced the first row.
  for (let i = 0; i < 30; i++) {
    await frame()
    if (target.getBoundingClientRect().top > to.top + 1) {
      send(document, 'pointerup', 0)
      return
    }
  }
  send(document, 'pointercancel', 0)
  if (handle.isConnected) window.alert('未能設為主圖，請用左側把手將圖片拖到第一張。')
}

async function promote(owner, field, handle) {
  const list = handles(field)
  const index = list.indexOf(handle)
  if (index < 1 || owner.moving || !field.isConnected) return
  const snapshot = owner.draft?.get()
  if (snapshot) {
    const gallery = snapshot.fields.gallery?.slice()
    if (snapshot.readOnly || !gallery?.[index]?.photo || gallery.length !== list.length) return
    gallery.unshift(...gallery.splice(index, 1))
    const result = owner.draft.patch([
      {op:'set', field:'gallery', value:gallery},
      {op:'set', field:'photo', value:gallery[0].photo}
    ], {expectedRevision:snapshot.revision})
    if (!result.ok) return window.alert('無法調整主圖，請確認目前的草稿狀態。')
  } else {
    owner.moving = true
    try { await moveToFirst(handle, list[0]) } finally { owner.moving = false }
  }
  await frame()
  const first = handles(field)[0]?.parentElement
  if (first && !first.nextElementSibling) first.click()
  field.scrollIntoView({block:'start'})
}

export function syncGallery(owner) {
  const field = owner.form.querySelector('[data-editorial-field="gallery"]')
  if (!field) return
  let first = true
  for (const handle of handles(field)) {
    const header = handle.parentElement
    const body = header.nextElementSibling
    const current = header.querySelector('[data-cl-cover]')
    // Collapsed items unmount the image control.
    if (body) header.toggleAttribute('data-cl-filled', !!body.querySelector('img'))
    if (!header.hasAttribute('data-cl-filled')) {
      current?.remove()
      continue
    }
    const kind = first ? 'main' : 'choose'
    first = false
    if (current?.dataset.clCover === kind) continue
    const action = document.createElement(kind === 'main' ? 'span' : 'button')
    action.dataset.clCover = kind
    action.textContent = kind === 'main' ? '主圖' : '設為主圖'
    if (kind === 'choose') {
      action.type = 'button'
      action.onclick = event => {
        event.preventDefault()
        event.stopPropagation()
        promote(owner, field, handle)
      }
    }
    current?.remove()
    header.insertBefore(action, header.querySelector('button'))
  }
}

// Server validation of repeater children does not dispatch HTML invalid.
export function revealGalleryError(form,error) {
  if (error?.code!=='VALIDATION_ERROR') return
  const path=error.details?.issues?.[0]?.path
  const match=/^gallery\.(\d+)\.photo$/.exec(path)
  if (!match) return
  const field=form.querySelector('[data-editorial-field="gallery"]')
  if (!field) return
  field.dispatchEvent(new Event('cl-reveal-field',{bubbles:true}))
  const header=handles(field)[Number(match[1])]?.parentElement
  if (header && !header.nextElementSibling) header.click()
  requestAnimationFrame(()=>{
    if (!field.isConnected) return
    const target=field.querySelector('[id="field-'+path+'"]')
    const control=target?.querySelector('button:not([disabled])')
    ;(control ?? target ?? header ?? field).scrollIntoView({block:'center'})
    control?.focus({preventScroll:true})
  })
}
