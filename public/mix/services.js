'use strict'

// 53570 I1. Artwork and service text are paired in the initial HTML.
// Follow the same middle line when scrolling or pressing a chapter number.
;(() => {
  const root = document.getElementById('service')
  const stage = root.querySelector('.sv-turntable')
  const rows = [...root.querySelectorAll('.sv-entry')]
  const controls = root.querySelectorAll('.sv-chapters button')
  // 插圖還沒固定到視窗時會跟著整區移動。切換與點選都依照同一條畫面中線。
  const readingLine = () => (innerHeight + mast.offsetHeight) / 2
  if (!rows.length) return
  let current = -1
  function select(i) {
    if (i === current) return
    current = i
    rows.forEach((row,k) => {
      const active = k === i
      row.classList.toggle('is-current',active)
      stage.children[k].classList.toggle('is-current',active)
      controls[k].setAttribute('aria-pressed',String(active))
    })
  }
  function sync() {
    const box = stage.getBoundingClientRect()
    if (!box.width || box.bottom < 0 || box.top > innerHeight) return
    const centre = readingLine()
    const i = rows.findIndex(row => row.getBoundingClientRect().bottom > centre)
    select(i < 0 ? rows.length - 1 : i)
  }
  // 首尾列要讓左側的標題和章節按鈕都留在畫面內。手機沒有固定插圖欄。
  function goTo(i, behavior) {
    if (!stage.clientWidth || !rows[i]) return false
    const row = rows[i].getBoundingClientRect()
    const edge = i === 0 ? -1 : i === rows.length - 1 ? 1 : 0
    const centre = readingLine() + edge * Math.min(row.height / 3, innerHeight / 10)
    window.scrollBy({top:row.top + row.height / 2 - centre,behavior})
    return true
  }
  window.chlnServiceView = {select:i=>goTo(i,'instant')}
  controls.forEach((btn,i)=>{
    btn.onclick = () => goTo(i,motion.matches ? 'instant' : 'smooth')
    rows[i].addEventListener('focusin',()=>select(i))
  })
  select(0)
  window.addEventListener('scroll',sync,{passive:true})
  window.addEventListener('resize',sync)
  sync()
})()
