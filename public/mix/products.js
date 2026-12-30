'use strict'

// E3-3. The SSR anchors supply the product names, paragraph breaks and destination URLs.
// Only the selected pack opens its link. Neighbouring packs and labels turn the carousel.
;(() => {
  const root = document.getElementById('products')
  const packs = [...root.querySelectorAll('.pd-pack')]
  if (!packs.length) return
  const slots = [...root.querySelectorAll('.pd-slot')]
  const headings = slots.map(slot => slot.querySelector('h3'))
  const links = headings.map(heading => heading.querySelector('a'))
  const status = root.querySelector('.pd-pager output')
  const pad = n => String(n).padStart(2, '0')
  const count = packs.length
  const labels = links.map((link, index) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.tabIndex = -1
    button.setAttribute('aria-label', ui('選擇產品，', 'Select ') + link.textContent)
    button.append(...link.firstElementChild.cloneNode(true).childNodes)
    button.onclick = () => arc(index)
    return button
  })
  const distance = value => value - Math.round(value / count) * count
  let current = 0, arcPosition = 0, arcFrame

  // The original shallow curve, with the last pack wrapping around to the first.
  function positionPacks(position) {
    arcPosition = position
    packs.forEach((button, k) => {
      const d = distance(k - position)
      const away = Math.abs(d)
      const style = button.style
      const label = slots[k].style
      if (away >= 2.8) {
        style.opacity = label.opacity = '0'
        return
      }
      const x = 1.093*d/(1+.019*d*d)
      const scale = 1/Math.sqrt(1+.27*d*d)
      const drop = 5.65*x*x
      style.transform = `translate3d(${100*x}%,${drop}%,0) scale(${scale})`
      style.setProperty('--pd-yaw', (-3.5*x) + 'deg')
      style.zIndex = String(30-Math.round(10*away))
      const fade = Math.min(1, (2.8-away)/.8)
      const visibility = `var(--pd-mobile-alpha,${fade})`
      const emphasis = away <= 1 ? 1 - .15*away : .85 - .10*Math.min(away-1,1)
      style.opacity = `calc(${visibility} * ${emphasis})`
      label.transform = `translate3d(${100*x}%,${drop*.65}%,0)`
      label.opacity = visibility
      const edge = Math.max(0, Math.min(1, (1.72-away)/.72))
      label.setProperty('--pd-edge', edge)
      style.setProperty('--pd-edge', edge)
    })
  }
  function arc(index, animate = true) {
    cancelAnimationFrame(arcFrame)
    current = (index + count) % count
    packs.forEach((button, k) => {
      const offset = distance(k - current)
      const active = offset === 0
      const slot = slots[k]
      slot.dataset.offset = button.dataset.offset = offset
      const child = active ? headings[k] : labels[k]
      if (slot.firstElementChild !== child) slot.replaceChildren(child)
      slot.inert = button.inert = Math.abs(offset) > 2
      button.tabIndex = active ? 0 : -1
      button.setAttribute('aria-label', (active ? ui('查看資料，', 'View details for ') : ui('選擇產品，', 'Select ')) + links[k].textContent)
    })
    if (status) status.textContent = pad(current+1) + ' / ' + pad(count)
    const start = arcPosition
    const delta = distance(current - start)
    if (!animate || motion.matches || !delta) return positionPacks(current)
    positionPacks(start)
    const duration = 620 + 110 * Math.max(0, Math.abs(delta)-1)
    const begin = performance.now()
    function move(now) {
      const t = Math.max(0, (now-begin)/duration)
      if (t >= 1 || motion.matches) return positionPacks(current)
      const progress = 1 - (1-t)**3 * (1+3*t)
      positionPacks(start + delta * progress)
      arcFrame = requestAnimationFrame(move)
    }
    arcFrame = requestAnimationFrame(move)
  }

  function browse(zone, step) {
    let start, swiped = false
    zone.addEventListener('pointerdown',event=>{
      swiped = false
      start = event.isPrimary && event.button===0 && !event.target.closest('.pd-turn') ? event : null
    })
    // Don't let a horizontal flick consume the next tap as a momentum stop.
    zone.addEventListener('touchmove',event=>{
      if (!start || event.touches.length!==1 || !event.cancelable) return
      const dx = event.touches[0].clientX-start.clientX
      const dy = event.touches[0].clientY-start.clientY
      if (Math.abs(dx)>Math.max(6,Math.abs(dy)*1.6)) event.preventDefault()
    },{passive:false})
    zone.addEventListener('dragstart',event=>event.preventDefault())
    zone.addEventListener('pointercancel',()=>{start = null})
    zone.addEventListener('pointerup',event=>{
      if (!start || start.pointerId !== event.pointerId) return
      const dx = event.clientX-start.clientX
      const dy = event.clientY-start.clientY
      start = null
      if (Math.abs(dx)>Math.max(38,Math.abs(dy)*1.6)) {
        swiped = true
        step(-Math.sign(dx))
      }
    })
    zone.addEventListener('click',event=>{
      if (!swiped || !event.detail) return
      event.stopImmediatePropagation()
      event.preventDefault()
      swiped = false
    },true)
    root.onkeydown = event=>{
      if (!['ArrowLeft','ArrowRight'].includes(event.key) || event.target.closest('.pd-band .primary')) return
      event.preventDefault()
      const onPhoto = event.target.closest('.pd-pack')
      const onLabel = event.target.closest('.pd-center a')
      step(event.key==='ArrowLeft'?-1:1)
      if (onPhoto) packs[current].focus({preventScroll:true})
      if (onLabel) links[current].focus({preventScroll:true})
    }
    root.querySelectorAll('.pd-turn').forEach(button=>{
      button.onclick = ()=>step(Number(button.dataset.step))
    })
  }
  packs.forEach((button, index) => {
    button.onclick = () => {
      if (index === current) links[index].click()
      else arc(index)
    }
  })
  arc(0, false)
  if (count > 1) browse(root.querySelector('.pd-arc'), delta => arc(current + delta))
  window.chlnProductView = {
    select(index) {
      if (Number.isInteger(index) && index >= 0 && index < count) arc(index, false)
    }
  }
})()
