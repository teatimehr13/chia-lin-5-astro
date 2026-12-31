// EmDash 1.8's live link uses /collection/slug by default. Keep its
// native target, icon, label and tab behaviour. Resolve from the published
// record only: a draft or an input value must never supply a public URL.
function destination(collection,item,section) {
  if (item?.status!=='published') return
  const slug=item.slug
  const publicData=item.liveData ?? (!item.draftRevisionId ? item.data : undefined)
  switch(collection) {
    case 'homepages': return '/'
    case 'site_settings': return '/'
    case 'site_pages': return section==='privacy' ? '/privacy-policy/' : '/contact/'
    case 'news_categories': return '/news/category/'+encodeURIComponent(slug)+'/'
    case 'product_categories': return '/categories/'+encodeURIComponent(slug)+'/'
    case 'news': {
      const article=publicData?.original_slug_zh?.trim() || slug
      if (/^[\p{L}\p{N}\p{M}_【】\-]+$/u.test(article)) return '/'+encodeURIComponent(article)+'/'
    }
  }
}

// The native restore operation cannot compare the reviewed version. Leave
// diff navigation and the exit control intact, including in compact mode.
export function historyNotice(form) {
  const bar=form.querySelector('.emdash-revision-bar')
  if (!bar) return
  const restore=bar.querySelector(':scope > div:last-of-type > button:last-child:not([role=switch])')
  if(restore){
    restore.hidden=true
    restore.disabled=true
  }
  if(bar.querySelector('[data-cl-history-note]'))return
  const note=document.createElement('p')
  note.dataset.clHistoryNote=''
  note.textContent='歷程僅供比對。請回到最新編輯頁，逐欄帶回需要的內容後儲存。'
  bar.append(note)
}

export function editorAccess(owner) {
  const {collection,form}=owner
  const restricted=['site_settings','product_categories','news_categories'].includes(collection)
  const events=new AbortController()
  const {signal}=events
  let state=restricted?'loading':'edit'
  const note=document.createElement('p')
  note.dataset.clReadOnly=''
  note.role='status'
  const locked=new Set()
  function unlock(){
    for(const control of locked)control.disabled=false
    locked.clear()
    note.remove()
    delete form.dataset.clRestricted
  }
  function sync(){
    if(collection!=='products'){
      const link=destination(collection,owner.publicItem,owner.tabs?.selected())
      for(const a of form.querySelectorAll('[data-emdash-editor-bar] a[target="_blank"]')){
        if(!a.hasAttribute('data-cl-live') && !a.hasAttribute('data-cl-awaiting-live') &&
           !a.pathname.startsWith('/'+collection+'/'))continue
        // Do not leave an invalid native href available via the context
        // menu or keyboard while the guarded snapshot is pending or failed.
        if(!link){
          a.removeAttribute('href')
          a.removeAttribute('data-cl-live')
          a.dataset.clAwaitingLive=''
          a.setAttribute('aria-disabled','true')
        }else{
          if(a.getAttribute('href')!==link)a.setAttribute('href',link)
          a.removeAttribute('data-cl-awaiting-live')
          a.removeAttribute('aria-disabled')
          a.dataset.clLive=''
        }
      }
    }
    historyNotice(form)
    if(state==='edit')return
    form.dataset.clRestricted=state
    // Keep actual publication and scheduled times visible. Only suppress
    // the native invitation to publish now while writing is unavailable.
    for(const p of form.querySelectorAll('[data-settings-section=publish] p')){
      p.toggleAttribute('data-cl-publish-hint',[
        '已可立即發佈，或排程稍後發佈','Ready to publish now or schedule for later'
      ].includes(p.textContent.trim()))
    }
    const panel=form.querySelector('[data-cl-translation]') ?? form.querySelector('[data-editorial-field]')?.parentElement
    if(panel && panel.previousElementSibling!==note)panel.before(note)
    // The role that may edit posts is still prevented from saving these
    // collections by content:beforeSave. Keep tabs and history browsable.
    for(const control of form.querySelectorAll(
      '[data-editorial-field] :is(input,textarea,select,button),'+
      '[data-cl-sections]+.cl-setting > button:nth-of-type(2),'+
      '[data-sidebar=sidebar] :is(input,textarea,select),button[type=submit],' +
      // EmDash groups discard, schedule (including changes/removal) and
      // date editing here. Keep the date disclosure and revisions usable.
      '[data-settings-section=publish] button:not([data-cl-date-toggle]),' +
      '[data-testid=content-trash-actions] button,' +
      '[data-emdash-editor-actions] button[aria-haspopup=dialog]'
    )){
      if(!control.disabled){
        control.disabled=true
        locked.add(control)
      }
    }
  }
  if(restricted){
    const block=event=>{
      if(state==='edit'||!form.isConnected)return
      if(event.type==='keydown' && !((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'))return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    form.addEventListener('submit',block,{capture:true,signal})
    window.addEventListener('keydown',block,{capture:true,signal})
    fetch('/_emdash/api/auth/me',{cache:'no-store',headers:{'X-EmDash-Request':'1'},signal})
      .then(r=>r.ok?r.json():null).catch(()=>null).then(result=>{
        if(signal.aborted)return
        const role=result?.data?.role
        if(role===50){
          state='edit'
          unlock()
        }else{
          state='view'
          note.textContent=typeof role==='number'
            ? '僅供檢視。只有管理員可以修改'+(collection==='site_settings'?'網站設定。':'分類。')
            : '無法確認權限，暫時僅供檢視。請重新載入。'
          sync()
        }
      })
  }
  return {sync,dispose(){
    events.abort()
    unlock()
    for(const a of form.querySelectorAll('[data-cl-live],[data-cl-awaiting-live]')){
      a.removeAttribute('data-cl-live')
      a.removeAttribute('data-cl-awaiting-live')
      a.removeAttribute('aria-disabled')
    }
  }}
}
