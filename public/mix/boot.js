// Preload at most 50 saved identifiers before the existing synchronous picker
// starts. First visits never request a second directory in the background.
;(()=>{
  const {catalog}=window.ChiaWP
  const files=document.currentScript.dataset.files.split(' ')
  const release=()=>document.dispatchEvent(new Event('chia-controls-ready'))
  function start(){
    for(const file of files){
      const script=document.createElement('script')
      if(file===files.at(-1))script.onload=script.onerror=release
      script.async=false
      script.src='/mix/'+file+'.js'
      document.body.appendChild(script)
    }
  }
  if(!catalog.partial)return start()
  const query=new URLSearchParams(location.search)
  const carried=location.hash.match(/^#clq=([^&]*)/)
  const chosen=new Set(carried ? carried[1].split(',').map(row=>row.split(':')[0]) : (query.get('items')||'').split(','))
  if(!carried&&!query.has('items'))try {
    const saved=JSON.parse(sessionStorage.getItem('chia-lin.preview.inquiry.v2')||'[]')
    if(Array.isArray(saved))for(const item of saved)if(typeof item?.[0]==='string')chosen.add(item[0])
  } catch {}
  const keys=[...chosen].filter(k=>/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(k)).slice(0,50)
  if(!keys.length)return start()
  const url=new URL('/api/catalogue.json',location.href)
  fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lang:catalog.lang,codes:keys}),
    cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(8000)}).then(r=>{
    if(!r.ok)throw Error('selection')
    return r.json()
  }).then(rows=>{
    const seen=new Map(catalog.items.map(i=>[i.productId,i]))
    catalog.items.push(...rows.filter(p=>{
      const current=seen.get(p.productId)
      return !current||current.code!==p.code||current.selectionVersion!==p.selectionVersion
    }))
  }).catch(()=>{
    const message=document.createElement('p')
    message.role='alert'
    message.textContent=catalog.lang==='en'?'Could not reload your selection. Please refresh.':'詢價清單暫時無法讀取，請重新整理。'
    document.body.prepend(message)
  }).finally(start)
})()
