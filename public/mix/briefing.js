'use strict'

// Keep the server-rendered pictures in place so the first slide is already loading before JS.
window.mountBriefing = function(root, {motion, mast, dialog}) {
  const controls = root.querySelector('.photo-controls')
  const toggle = controls.querySelector('.photo-toggle')
  const buttons = controls.querySelectorAll('button[aria-pressed]')
  const slides = [...root.querySelectorAll('.consultation picture')].map((photo, index) => {
    const source = photo.querySelector('source')
    const image = photo.querySelector('img')
    const mobile = matchMedia(source.media)
    const name = photo.dataset.scene
    // A replacement photo can disappear between rendering and download.
    const candidates = (file, ...choices) => [...new Set([...choices, ChiaWP.home.media?.[file]?.url, ChiaWP.base + file].filter(Boolean))]
    const horizontal = candidates(name + '.webp', image.dataset.original).slice(1)
    const vertical = candidates(name + '-mobile.webp', source.dataset.original, ChiaWP.home.slides[index]?.desktop).slice(1)
    function fallback() {
      if (mobile.matches) {
        if (vertical.length) {
          const attrs = ChiaPhotos.attrs(vertical.shift(), 'portrait')
          source.srcset = attrs.srcset || attrs.src
        }
      } else if (horizontal.length) ChiaPhotos.set(image, horizontal.shift(), 'banner')
    }
    image.addEventListener('error', fallback)
    if (image.complete && !image.naturalWidth) fallback()
    const button = buttons[index]
    button.onclick = () => select(index, true)
    return {photo, button}
  })
  if (!slides.length) return
  let current = 0, timer, warm, start, playing = !motion.matches
  // Opacity alone puts all five slides inside the lazy-loading threshold.
  // Bring the next slide into layout shortly before its cross-fade.
  function prepare(index) {
    const picture = slides[index % slides.length].photo
    picture.style.removeProperty('display')
    return picture.querySelector('img')
  }
  function prepareNext() {
    clearTimeout(warm)
    if (playing && !document.hidden) warm = setTimeout(() => {
      if (root.getBoundingClientRect().bottom > mast.offsetHeight) prepare(current + 1)
    }, 2400)
  }
  function select(index, manual = false) {
    current = (index + slides.length) % slides.length
    prepare(current)
    controls.dataset.current = String(current+1).padStart(2,'0')
    slides.forEach(({photo, button}, i) => {
      photo.setAttribute('aria-hidden', String(i !== current))
      button.setAttribute('aria-pressed', String(i === current))
    })
    if (manual) autoplay(false)
    else prepareNext()
  }
  root.addEventListener('touchcancel', () => { start = null }, {passive: true})
  function autoplay(on) {
    clearInterval(timer)
    on = on && slides.length > 1
    playing = on
    prepareNext()
    toggle.setAttribute('aria-label', on ? ui('暫停輪播', 'Pause slideshow') : ui('播放輪播', 'Play slideshow'))
    toggle.classList.toggle('paused', !on)
    if (!on || document.hidden) return
    timer = setInterval(() => {
      if (dialog?.open || mast.matches('.mega-open,.mobile-open')) return
      if (root.getBoundingClientRect().bottom <= mast.offsetHeight) return
      const next = prepare(current + 1)
      if (next.naturalWidth) select(current + 1)
    }, 4000)
  }
  toggle.onclick = () => autoplay(!playing)
  controls.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    select(current + (event.key === 'ArrowLeft' ? -1 : 1), true)
    slides[current].button.focus({preventScroll: true})
  })
  root.addEventListener('touchstart', event => {
    start = event.touches.length === 1 ? event.touches[0] : null
  }, {passive: true})
  root.addEventListener('touchend', event => {
    if (!start) return
    const dx = event.changedTouches[0].clientX - start.clientX
    const dy = event.changedTouches[0].clientY - start.clientY
    if (Math.abs(dx) > Math.max(45, Math.abs(dy) * 1.5)) select(current - Math.sign(dx), true)
    start = null
  }, {passive: true})
  motion.addEventListener('change', () => autoplay(!motion.matches))
  document.addEventListener('visibilitychange', () => autoplay(playing))
  autoplay(playing)

  window.chlnSlider = {
    select(index) { select(Number.isInteger(index) ? index : current, true) },
    current: () => current
  }
}
