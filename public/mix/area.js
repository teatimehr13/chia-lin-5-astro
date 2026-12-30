'use strict'

// The list and the three pins share a single selection and live region.
;(() => {
  const section = $('#area')
  const sectionStyle = getComputedStyle(section)
  const cities = $$('#cities [data-city]')
  const controls = $$('#area [data-city]')
  const detail = $('#branch')
  const counties = $('#office-counties').content.firstElementChild
  section.querySelector('.network-districts').after(counties)
  controls.forEach(button => {
    button.onclick = () => {
      const selected = cities[Number(button.dataset.city)]
      if (!selected) return
      for (const control of controls) {
        control.setAttribute('aria-pressed', String(control.dataset.city === button.dataset.city))
      }
      detail.querySelector('h3').textContent = selected.textContent
      detail.querySelector('p').textContent = selected.dataset.note
    }
  })

  let tick = 0
  function syncSky() {
    tick = 0
    if (!section.hasAttribute('data-reveal')) return
    const top = section.getBoundingClientRect().top
    // Keep the map and title at the same height when the section padding changes.
    const extra = Number.parseFloat(sectionStyle.getPropertyValue('--section-extra')) || 0
    const start = Math.max(mast.offsetHeight + 2, innerHeight * (innerWidth <= 760 ? .23 : ChiaLayouts.areaDesktopTrigger / 100) - extra)
    const slack = section.classList.contains('sky-visible') ? 24 : 0
    section.classList.toggle('sky-visible',motion.matches || top <= start + slack)
  }
  function queueSky() {
    if (!tick && section.hasAttribute('data-reveal')) tick = requestAnimationFrame(syncSky)
  }
  window.addEventListener('scroll',queueSky,{passive:true})
  window.addEventListener('resize',queueSky)
  motion.addEventListener('change',queueSky)

  syncSky()
})()
