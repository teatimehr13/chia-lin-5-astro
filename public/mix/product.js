'use strict'

// Product text and gallery controls already arrive in the SSR response.
const productPage=$('#product')
function bindAlbum(p) {
  const photos=p.gallery
  const opener=productPage.querySelector('.photo-open')
  if(!opener)return
  const album=opener.closest('.product-album')
  const thumbs=Array.from(productPage.querySelectorAll('[data-photo]'))
  const multi=photos.length>1
  const zoom=document.createElement('dialog')
  zoom.id='product-zoom'
  zoom.setAttribute('aria-label',p.title+catalogText(' 放大圖片',' · Zoom'))
  zoom.innerHTML=`<div class="zoom-stage"><img alt=""></div>
    <button type="button" class="zoom-close" aria-label="${catalogText('關閉放大圖片','Close zoom')}" autofocus>${icon('x')}</button>
    ${multi?`<div class="zoom-steps">
      <button type="button" data-slide="-1" aria-label="${catalogText('上一張','Previous image')}">${icon('chevron-left')}</button>
      <output aria-live="polite"></output>
      <button type="button" data-slide="1" aria-label="${catalogText('下一張','Next image')}">${icon('chevron-right')}</button>
    </div>`:''}`
  document.body.append(zoom)
  drawIcons(zoom)
  let current=0
  // Keep actual image elements in this page only. Reassigning src would fetch
  // private, no-store media again, even when returning to the previous photo.
  function stageImages(stage,role) {
    let shown=stage.querySelector('img')
    const images=new Map()
    if(role==='detail')images.set(0,shown)
    let pending
    function get(i,background=false) {
      let img=images.get(i)
      if(!img||(img.complete&&!img.naturalWidth)){
        const {url,pixels}=photos[i]
        img=new Image()
        images.set(i,img)
        ChiaPhotos.set(img,url,role,pixels)
        if(background){
          img.fetchPriority='low'
          img.decode().catch(()=>{}) // Retry failed images on selection.
        }
      }
      return img
    }
    return i=>{
      pending?.abort()
      const img=get(i)
      const next=(i+1)%photos.length
      const prev=(i+photos.length-1)%photos.length
      for(const key of images.keys()){
        if(key!==i&&key!==next&&key!==prev)images.delete(key)
      }
      img.alt=p.alt+(multi?' ('+(i+1)+'/'+photos.length+')':'')
      const display=()=>{
        // A late response must not undo another click, swipe or key press.
        if(current!==i||images.get(i)!==img)return
        if(img!==shown){
          shown.replaceWith(img)
          shown=img
        }
        // Wait for the requested main image. Never speculate on zoom files.
        if(multi&&role==='detail'&&img.naturalWidth&&!navigator.connection?.saveData)get(next,true)
      }
      if(img.complete&&img.naturalWidth)display()
      else {
        img.fetchPriority='high'
        if(role==='zoom')display()
        // Keep the previous picture visible while the next one is in flight.
        pending=new AbortController()
        const options={once:true,signal:pending.signal}
        img.addEventListener('load',display,options)
        img.addEventListener('error',()=>{
          images.delete(i)
          if(current===i&&img!==shown){
            shown.replaceWith(img)
            shown=img
          }
        },options)
      }
    }
  }
  const showDetail=stageImages(opener,'detail')
  const showZoom=stageImages(zoom,'zoom')
  function select(index) {
    current=(index+photos.length)%photos.length
    showDetail(current)
    if(zoom.open){
      showZoom(current)
      if(multi)zoom.querySelector('output').textContent=(current+1)+' / '+photos.length
    }
    thumbs.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===current)))
    if(!multi)return
    const strip=thumbs[current].parentElement
    const t=thumbs[current].getBoundingClientRect(), r=strip.getBoundingClientRect()
    if(t.left<r.left||t.right>r.right)strip.scrollLeft+=t.left-r.left-(r.width-t.width)/2
  }
  opener.addEventListener('click',()=>{
    zoom.showModal()
    select(current)
  })
  zoom.querySelector('.zoom-close').onclick=()=>zoom.close()
  zoom.addEventListener('click',e=>{if(e.target===zoom)zoom.close()})
  zoom.addEventListener('close',()=>opener.focus({preventScroll:true}))
  if(!multi)return
  select(0)
  for(const root of [album,zoom]){
    root.addEventListener('click',e=>{
      const b=e.target.closest('button')
      if(b?.hasAttribute('data-photo'))select(Number(b.dataset.photo))
      if(b?.hasAttribute('data-slide'))select(current+Number(b.dataset.slide))
    })
    root.addEventListener('keydown',e=>{
      if(e.altKey||e.metaKey||e.ctrlKey)return
      const next={ArrowLeft:current-1,ArrowRight:current+1,Home:0,End:photos.length-1}[e.key]
      if(next===undefined)return
      e.preventDefault()
      select(next)
      if(e.target.hasAttribute('data-photo'))thumbs[current].focus({preventScroll:true})
    })
    const stage=root===album?opener:zoom.querySelector('.zoom-stage')
    let start
    stage.addEventListener('touchstart',e=>{start=e.touches.length===1?e.touches[0]:null},{passive:true})
    stage.addEventListener('touchcancel',()=>{start=null})
    stage.addEventListener('touchend',e=>{
      if(!start||e.touches.length)return
      const dx=e.changedTouches[0].clientX-start.clientX,dy=e.changedTouches[0].clientY-start.clientY
      start=null
      if(Math.abs(dx)>40&&Math.abs(dx)>1.5*Math.abs(dy)){
        if(e.cancelable)e.preventDefault()
        select(current+(dx<0?1:-1))
      }
    },{passive:false})
  }
}


if(ChiaWP.page==='product'){
  const p=ChiaCatalog.byCode.get(ChiaWP.code)
  const holder=productPage.querySelector('.related>div')
  if(holder){
    const matches=Array.from(holder.querySelectorAll('[data-product]'),link=>ChiaCatalog.byCode.get(link.dataset.product))
    if(matches.every(Boolean))enhanceCards(holder,matches)
  }
  const title=productPage.querySelector('h1')
  if(title)title.innerHTML=typeset(title.textContent)
  const specCell=productPage.querySelector('[data-spec]')
  if(specCell)specCell.innerHTML=ChiaCatalog.formatSpec(specCell.textContent)
  const cover=productPage.querySelector('.photo-open img')
  if(cover) {
    const original=i=>({url:i.dataset.original||i.getAttribute('src'),pixels:Number(i.dataset.pixels)||0})
    const gallery=Array.from(productPage.querySelectorAll('[data-photo] img'),original)
    bindAlbum({alt:cover.alt,title:productPage.querySelector('h1').textContent,gallery:gallery.length?gallery:[original(cover)]})
  }
  for(const a of productPage.querySelectorAll('[data-return]'))a.href=returnToCatalog()
  for(const a of productPage.querySelectorAll('[data-product]')){
    const related=ChiaCatalog.byCode.get(a.dataset.product)
    if(related)a.href=productLink(related)
  }
  if (p) {
    const btn=productPage.querySelector('.product-actions .pick')
    if(btn)btn.dataset.pick=p.id
  }
  refreshPicks()
  drawIcons(productPage)
}
if(ChiaWP.page==='inquiry')inquiryView.show('G')
