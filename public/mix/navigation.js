// The original rail scrolls horizontally. Position open panels outside that
// clipping area and keep native <details> keyboard controls.
;(() => {
  const mast = document.getElementById('mast')
  const rail = mast.querySelector('.rail nav')
  const groups = [...rail.querySelectorAll('.nav-parent details')]
  function closeOutside(target) {
    for (const group of groups) if (!group.parentElement.contains(target)) group.open = false
  }
  for (const group of groups) {
    group.addEventListener('toggle', () => {
      if (!group.open) return
      closeOutside(group)
      const nav = group.parentElement.getBoundingClientRect()
      const left = Math.max(8,Math.min(nav.left - 12,innerWidth - group.querySelector('ul').offsetWidth - 16))
      group.style.setProperty('--nav-x',left+'px')
      group.style.setProperty('--nav-y',nav.bottom+'px')
    })
    group.parentElement.addEventListener('pointerleave', () => {
      if (!group.parentElement.contains(document.activeElement)) group.open = false
    })
  }
  for (const type of ['click','focusin']) document.addEventListener(type,e=>closeOutside(e.target))
  mast.querySelector('#browse')?.addEventListener('pointerenter',()=>closeOutside(null))
  document.addEventListener('keydown',e=>{
    if (e.key!=='Escape') return
    groups.find(group=>group.open)?.querySelector('summary').focus()
    closeOutside(null)
  })
  rail.addEventListener('scroll',()=>closeOutside(null))
  window.addEventListener('resize',()=>closeOutside(null))
})()
