// Equivalent of the WordPress homepage canvas. Show the real published route
// at the requested CSS viewport, without sending the form or copying its fields.
export function publishedPreview(nav) {
  const panel = document.createElement('details')
  panel.dataset.clPublished = ''
  panel.innerHTML = `<summary>已發布的首頁預覽</summary>
    <div><button type="button" data-width="1440" aria-pressed="true">桌機</button>
    <button type="button" data-width="390" aria-pressed="false">手機</button>
    <button type="button" data-path="/" aria-pressed="true">中文</button>
    <button type="button" data-path="/en/" aria-pressed="false">英文</button>
    <button type="button" data-reload>重新載入</button>
    <a target="_blank" rel="noopener" href="/">另開分頁</a></div>
    <p>這裡顯示已發布的內容。更新後請重新載入。</p>
    <div data-viewport><iframe title="已發布的首頁" referrerpolicy="no-referrer"></iframe></div>`
  const frame=panel.querySelector('iframe')
  const view=frame.parentElement
  const link=panel.querySelector('a')
  let width=1440
  function resize(){
    if(!panel.open||!view.clientWidth)return
    const scale=Math.min(1,view.clientWidth/width)
    const height=Math.min(width===390?784:940,Math.round(470/scale))
    view.style.height=Math.ceil(scale*height)+'px'
    Object.assign(frame.style,{width:width+'px',height:height+'px',transform:'scale('+scale+')'})
  }
  function load(){ frame.src=link.pathname }
  panel.ontoggle=()=>{
    if(panel.open){
      if(!frame.hasAttribute('src'))load()
      resize()
    }else frame.removeAttribute('src')
  }
  panel.onclick=e=>{
    const button=e.target.closest('button')
    if(!button)return
    for(const attr of ['data-width','data-path']){
      if(button.hasAttribute(attr))for(const peer of panel.querySelectorAll('['+attr+']'))
        peer.setAttribute('aria-pressed',String(peer===button))
    }
    if(button.hasAttribute('data-width')){
      width=Number(button.dataset.width)
      resize()
    }else {
      if(button.dataset.path)link.href=button.dataset.path
      load()
    }
  }
  const observer=new ResizeObserver(resize)
  observer.observe(view)
  nav.before(panel)
  return ()=>{observer.disconnect();panel.remove()}
}
