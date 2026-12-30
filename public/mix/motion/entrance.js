'use strict'

// ?motion=CB5 selects Hero, section titles and body, in that order.
;(() => {
  const html = document.documentElement
  if (!html.dataset.rhythm || html.dataset.heroCopy || html.dataset.heroType) return
  const titleEffects = {A:'fade', B:'mask', C:'wipe', D:'letter', E:'trace', F:'glide'}
  const copyEffects = {1:'fade', 2:'rise', 3:'glide', 4:'blur', 5:'rise'}
  const reduced = matchMedia('(prefers-reduced-motion:reduce)')
  const narrow = matchMedia('(max-width:760px)')
  const pending = new Set()
  const running = new Map()
  const queues = new Map()
  let selection = '', frame = 0

  // Use the original text nodes again after playback. The carousel and links stay mounted.
  function play(item, wait) {
    const {el, effect, heading, photo} = item
    const reset = []
    const phased = !heading && selection[2] === '5'
    let end = 0
    function animate(node, name, offset = 0) {
      const delay = wait + offset
      node.style.setProperty('--motion-delay',delay+'ms')
      node.dataset.motion = name
      node.classList.add('is-visible')
      if (photo) node.classList.add('entry-photo')
      if (phased && name === 'rise') {
        if (!node.closest('#hero')) node.style.setProperty('--entry-distance','2.5rem')
        node.style.setProperty('--motion-duration','1s')
      }
      end = Math.max(end,delay + 1250)
      reset.push(() => {
        delete node.dataset.motion
        node.classList.remove('is-visible','entry-photo')
        for (const key of ['--motion-delay','--entry-distance','--motion-duration']) node.style.removeProperty(key)
      })
    }
    if (heading && ['mask','letter','trace'].includes(effect)) {
      const hero = el.matches('h1')
      const first = node => [...node.childNodes].find(part => part.nodeType === 3 && part.textContent.trim())
      const parts = hero ? [first(el),first(el.querySelector('span'))] : [first(el),first(el.querySelector('small'))]
      let index = 0
      for (const [line,text] of parts.entries()) {
        if (!text) continue
        const word = document.createElement('span')
        const letters = effect === 'letter' && (hero || line === 1)
        if (letters) {
          // Splitting a word can change its kerning. Hold the original inline width.
          const run = document.createRange()
          run.selectNodeContents(text)
          word.style.width = run.getBoundingClientRect().width+'px'
        }
        word.dataset.word = ''
        text.replaceWith(word)
        reset.push(() => word.replaceWith(text))
        if (letters) {
          for (const glyph of text.textContent) {
            const letter = document.createElement('span')
            letter.textContent = glyph
            animate(letter,'letter',index++ * 55)
            word.append(letter)
          }
        } else {
          word.textContent = text.textContent
          if (!hero && line === 0 && effect !== 'mask') animate(word,'fade',160)
          else animate(word,effect,line * 140)
        }
      }
    } else animate(el,effect)
    const finish = () => {
      clearTimeout(timer)
      reset.forEach(fn => fn())
      running.delete(el)
    }
    const timer = setTimeout(finish,effect === 'pins' ? wait + 1650 : end)
    running.set(el,finish)
  }

  function collect() {
    const hero = titleEffects[selection[0]], title = titleEffects[selection[1]]
    const body = copyEffects[selection[2]], staged = selection[2] === '5'
    const add = (selector,opts = {}) => {
      if (!(opts.heading ? opts.effect : body)) return
      for (const el of document.querySelectorAll(selector)) {
        pending.add({
          el, effect:opts.photo || opts.fixed ? 'fade' : body,
          anchor:staged && el.closest('#about') && !narrow.matches ? document.querySelector('#about') : el,
          ...opts
        })
      }
    }
    add('#hero .briefing-copy h1',{heading:true,effect:hero})
    add('main .company-name',{heading:true,effect:title})
    add('#hero .briefing-copy p',{delay:hero ? 450 : 0})
    add('.company-photos > img,.company-photos figure',{photo:true,group:'photos',delay:staged ? 200 : 0})
    add('.company-intro p,.company-intro .company-link',{group:'about',delay:staged ? 500 : 0})
    add(narrow.matches ? '#service[data-art=I1] .sv-entry .sv-scene' : '#service[data-art=I1] .sv-turntable',
      {photo:true,delay:0})
    add('.sv-info',{group:'service'})
    add('.pd-head .pd-pager',{fixed:true})
    add('.pd-arc',{photo:true,delay:staged ? 200 : 0})
    add('.pd-center,.pd-band .primary',{group:'product',delay:staged ? 450 : 0})
    add('#area .territory > p',{group:'area'})
    add('#cities',{fixed:true,group:'area'})
    add('#branch,#area .company-link',{group:'area'})
    add('#area[data-map-style=veil] .map',{effect:'pins',delay:0})
    add('.nw-head .company-link',{delay:title ? 450 : 0})
    add('.nw-lines .nw-item',{group:'news'})
    add('.ct-records > div',{group:'contact'})
    add('.ft-brand,#footer > div:last-child',{group:'footer'})
  }

  // Queue only the items that are on screen. A later row never waits for offscreen rows.
  function check(replay = false) {
    frame = 0
    const now = performance.now(), height = innerHeight, top = mast.offsetHeight
    const bottom = scrollY + height >= html.scrollHeight - 2
    const visible = []
    for (const item of pending) {
      const box = item.el.getBoundingClientRect()
      const group = item.anchor !== item.el
      const y = group ? item.anchor.getBoundingClientRect().top : box.top
      const trigger = group ? .4 : narrow.matches && selection[2] === '5' ? .8 : .9
      if (box.bottom <= top || !box.width || (!group && box.top >= height)) continue
      if (y < height * trigger || bottom || (replay && box.top < height)) visible.push(item)
    }
    for (const item of visible) {
      pending.delete(item)
      item.el.classList.remove('entry-wait')
      if (item.el.contains(document.activeElement)) continue
      const step = item.photo ? 150 : selection[2] === '2' ? 250 : selection[2] === '5' ? 150 : 95
      let start = now + (item.delay ?? (item.heading || selection[2] !== '5' ? 0 : 320))
      if (item.group) {
        start = Math.max(start,queues.get(item.group) || 0)
        queues.set(item.group,start+step)
      }
      play(item,start-now)
    }
  }
  function queue() {
    if (pending.size && !frame) frame = requestAnimationFrame(() => check())
  }
  function focus(event) {
    for (const item of pending) {
      if (!item.el.contains(event.target)) continue
      item.el.classList.remove('entry-wait')
      pending.delete(item)
    }
    // Pointer focus fires before click. Moving a target then can lose the click.
    if (!event.target.matches(':active') || event.target.matches(':focus-visible')) {
      for (const [el,finish] of running) if (el.contains(event.target)) finish()
    }
  }
  function clear() {
    cancelAnimationFrame(frame)
    frame = 0
    for (const item of pending) item.el.classList.remove('entry-wait')
    pending.clear()
    queues.clear()
    for (const finish of running.values()) finish()
    removeEventListener('scroll',queue)
    removeEventListener('resize',queue)
    document.removeEventListener('focusin',focus)
  }
  function start(replay) {
    clear()
    const enabled = !!selection && selection !== '000' && !reduced.matches
    html.classList.toggle('motion-ready',enabled)
    if (!enabled) return
    collect()
    for (const item of pending) item.el.classList.add('entry-wait')
    check(replay)
    addEventListener('scroll',queue,{passive:true})
    addEventListener('resize',queue)
    document.addEventListener('focusin',focus)
  }
  function set(code,replay = true) {
    selection = html.dataset.rhythm === 'I' ? ChiaLayouts.motionCode(code) : ''
    start(replay)
  }
  const replay = () => { if (selection) start(true) }
  window.ChiaEntrance = {set,replay}
  reduced.addEventListener('change',replay)
  narrow.addEventListener('change',replay)
  set(pageOptions.get('motion') ?? ChiaLayouts.briefingMotion,false)
})()
