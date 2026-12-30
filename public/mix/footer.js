'use strict'

;(() => {
  const params = new URLSearchParams(location.search)
  const archived = params.get('still') === '1' || ChiaLayouts.valid(params.get('v'))
  const mode = params.get('footer') ?? (archived ? null : ChiaLayouts.briefingFooter)
  const validMode = value => typeof value === 'string' && /^(?:[0A-E]|A[123])$/.test(value)
  if (!briefing || !validMode(mode)) return

  const root = $('#footer')
  // Only the footer picker tracks a section beyond Contact.
  if (params.has('footer')) root.dataset.preview = ''
  const original = [...root.childNodes]
  const [logo,address,up,credits] = root.children
  const street = ChiaCatalog.text(address.firstChild.textContent)
  const mail = address.querySelector('[href^="mailto:"]').outerHTML
  const phone = address.querySelector('[href^="tel:"]')
  const brand = `<div class="ft-brand">
    ${logo.outerHTML}
    <address><span>${street}</span>${phone?.textContent.trim() ? phone.outerHTML : ''}${mail}</address>
  </div>`
  const links = sections.slice(2).map(([id,label]) =>
    `<a href="#${id}">${label}${icon('arrow-right')}</a>`).join('')
  const directory = `<nav class="ft-links" aria-label="頁尾導覽">${links}</nav>`
  const simple = {
    A1:`${logo.outerHTML}<address class="ft-info">
      <span>${icon('map-pin')}${street}</span><span>${icon('mail')}${mail}</span>
    </address>`,
    A2:`${logo.outerHTML}<address class="ft-info">
      <span><span class="ft-label">公司地址</span>${street}</span>
      <span><span class="ft-label">電子信箱</span>${mail}</span>
    </address>`,
    A3:brand
  }
  const catalogue = `<a class="ft-book" href="${home}products/"${tab}>
    <span lang="en">Product Catalog</span>
    <strong>完整產品目錄</strong>
    <svg viewBox="0 0 160 124" fill="none" stroke="currentColor" stroke-width="1.35" aria-hidden="true">
      <path d="M2 34 57 7Q69 3 80 8L149 37 79 71Q69 74 58 69Z"/>
      <path d="M2 34V47L58 82Q69 87 79 84L149 50V37M11 53 2 57 58 92Q69 97 79 94L149 60 138 55M2 57V68L58 103Q69 108 79 105L149 71V60M11 74 2 78 58 113Q69 118 79 115L149 81 138 76M68.5 72v13m0 10v11"/>
      <path d="M42 32 74 17M49 36 83 20M56 40 74 32M82 76 140 48"/>
    </svg>
    ${icon('arrow-up-right')}
  </a>`
  const wordmark = `<svg class="ft-wordmark" viewBox="0 0 1200 138" aria-hidden="true">
    <path d="M116 36A58 62 0 1 0 116 102M213 9V129M213 68H306M306 9V129M421 9V129"/>
    <path d="M518 130 569 10H575L626 130M535 92H609M826 9V123H901M992 9V129M1100 129V10H1103L1190 127H1193V9"/>
  </svg>`
  let current
  function render(next) {
    if (next === current) return
    current = next
    if (next === '0') {
      delete root.dataset.footer
      root.replaceChildren(...original)
      return
    }
    root.dataset.footer = next
    root.innerHTML = `<div class="ft-inner">
      ${simple[next] ?? brand + directory}${next === 'D' ? catalogue : ''}
      <a class="ft-up" href="#top" aria-label="${up.getAttribute('aria-label')}">
        ${icon('arrow-up')}<span lang="en">Top</span>
      </a>
      ${next === 'E' ? wordmark : ''}
    </div>`
    // Keep the existing live scene attribution and privacy link when switching layouts.
    root.append(credits)
    drawIcons(root)
  }
  render(mode)
  window.addEventListener('message',({source,data}) => {
    if (source !== parent || data?.type !== 'footer:show' || !validMode(data.mode)) return
    if (dialog.open) dialog.close()
    render(data.mode)
    if (data.target === 7) {
      // On tall screens the complete contact section is already in view at the bottom.
      const fits = root.offsetHeight + $('#contact').offsetHeight + mast.offsetHeight <= innerHeight + 4
      moveTo(fits ? 6 : 7)
    } else {
      closeMenus()
      root.scrollIntoView({block:'start',behavior:'instant'})
    }
    track()
  })
})()
