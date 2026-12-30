// Usage: node scripts/comparison.mjs [site|preview]
// Regenerate from local captures only. The HTML embeds the index so file:// needs no fetch.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const start = performance.now()
const target = process.argv[2] || 'site'
if (!['site', 'preview'].includes(target)) throw Error('Expected site or preview')
const base = fileURLToPath(new URL('../', import.meta.url))
const read = name => JSON.parse(readFileSync(base + name, 'utf8'))
const evidence = file => base + 'evidence/' + file
const source = read('src/site/paths.json')
const langs = ['zh','en'], widths = [1440,820,390,320]
const hosts = {wp:'http://127.0.0.1:53570', site:target==='site'?'http://localhost:4601':'http://localhost:4602'}
const labels = {screens:'主要頁面', products:'產品', categories:'分類', actions:'互動畫面'}
const screens = {home:'首頁',catalog:'產品介紹', product:'產品詳情 · 70',news:'最新消息',contact:'聯絡我們',
  privacy:'隱私權政策',category:'主分類 · 神經系統藥物',sub:'子分類 · 抗憂鬱劑',search:'搜尋結果','404':'找不到頁面'}
for (const [index, story] of source.stories.entries()) {
  screens[index ? 'story-'+story.id : 'story'] = '消息內文 '+(index+1)
}
const actions = {'news-anchor':'首頁 · 最新消息錨點', mega:'首頁 · 展開產品選單'}
const sets = ['wp',target].map(side => {
  const load = file => existsSync(evidence(file)) ? read('evidence/'+file) : {}
  return { side, screens:load('screens/'+side+'/metrics.json'), atlas:load('atlas/'+side+'/index.json') }
})
const specs = []
for (const lang of langs) {
  for (const [id,title] of Object.entries(screens).sort(([a],[b])=>(a==='404')-(b==='404'))) {
    const key = lang+'-'+id
    const ref = sets.map(s=>s.screens[key+'-1440']).find(Boolean)
    specs.push({group:'screens',key,id,lang,title:title+(id.startsWith('story')?' · '+(ref?.heads?.[0]??''):'')})
  }
}
for (const [id,title] of Object.entries(actions)) specs.push({group:'actions',id,key:id,title,lang:'zh'})
for (const group of ['products','categories']) {
  const items = new Map(read('fixtures/full/'+group+'.json').map(r=>[r.slug,r.data]))
  for (const item of source[group]) {
    const id = item.code||'cat-'+item.id
    for (const lang of langs) specs.push({group,id,lang,key:lang+'-'+id,path:item[lang],
      title:(item.code||item.id)+' · '+(items.get(item.slug)?.['title_'+lang]||item.slug)})
  }
}

const round = n => Math.round(n*1000)/1000
const signed = n => (n>0?'+':'')+n
// Decode, never resize. Comparing the shared rectangle avoids stretching a shorter page.
function difference(a,b,limit) {
  const w=Math.min(a.info.width,b.info.width), h=Math.min(a.info.height,b.info.height)
  let sum=0, changed=0, first=null, beforeFooter=null
  for (let y=0;y<h;y++) {
    const prev=changed
    for (let x=0,i=y*a.info.width*3,j=y*b.info.width*3;x<w;x++,i+=3,j+=3) {
      const r=Math.abs(a.data[i]-b.data[j]), g=Math.abs(a.data[i+1]-b.data[j+1]), blue=Math.abs(a.data[i+2]-b.data[j+2])
      sum+=r+g+blue
      if (Math.max(r,g,blue)>24) changed++
    }
    if (first===null && changed-prev>w*.05) first=y
    if (y+1===limit) beforeFooter=round(100*changed/(w*limit))
  }
  return {width:w,height:h,mae:round(sum/(3*w*h)),changedPct:round(100*changed/(w*h)),beforeFooterPct:beforeFooter,firstRow:first}
}
function capture(spec,width,set) {
  const {group,id,key}=spec
  const atlas=group==='products'||group==='categories', action=group==='actions'
  const name=action?key:key+'-'+width
  const entry=atlas?set.atlas[key]:set.screens[action?'zh-home-1440':name]
  const view=atlas?entry?.screens?.find(x=>x.w===width):entry
  const file=(atlas?'atlas':'screens')+'/'+set.side+'/'+name+'.jpg'
  const issues=[]
  const row={file:existsSync(evidence(file))?file:null,path:action?(id==='news-anchor'?'/#news':'/'):entry?.path||spec.path,
    finished:entry?.finished,status:entry?.status,height:action?960:atlas?view?.height:view?.total,
    overflow:action?null:view?.overflow,images:action?null:atlas?view?.images:view?.images?.length,issues}
  if(!row.file) issues.push('未取得截圖')
  if(!entry?.finished||!view||(atlas&&!entry.complete)||!row.height) issues.push('量測未完成')
  else {
    const expected=id==='404'?404:200
    if(entry.status!==expected) issues.push('HTTP '+entry.status+'，預期 '+expected)
    if(atlas && (entry.path!==spec.path||entry.finalPath!==entry.path)) issues.push('網址有異動')
    if(!atlas && entry.width!==width) issues.push('量測寬度有異')
    if(row.overflow>0) issues.push('橫向溢出 '+row.overflow+' px')
    if(row.images>0) issues.push('未載入圖片 '+row.images+' 張')
    const errors=entry.issues??entry.error??[]
    if(errors.length) issues.push('擷取異常 '+errors.length+' 項')
    const network=(entry.network||[]).filter(([status,path])=>!(expected===404&&status===404&&path===entry.path))
    if(network.length) issues.push('網路異常 '+network.length+' 項')
    const consoleErrors=(entry.console||[]).filter(e=>!(expected===404&&e.includes('status of 404')))
    if(consoleErrors.length) issues.push('主控台錯誤 '+consoleErrors.length+' 項')
    if(!action && !atlas) row.boxes=Object.fromEntries(Object.entries(entry.sections||{}).filter(([,box])=>box[2]>0))
  }
  return row
}
async function decode(row, width, scale, pixels) {
  if(!row.file) return
  try {
    const input=sharp(readFileSync(evidence(row.file)),{failOn:'warning'})
    const result=pixels ? await input.toColourspace('srgb').raw().toBuffer({resolveWithObject:true}) : null
    const info=result?.info||await input.metadata()
    row.px=[info.width,info.height]
    if(Math.abs(info.width-width*scale)>0.99||Math.abs(info.height-row.height*scale)>1.01) row.issues.push('圖檔與量測尺寸不符')
    return result
  } catch {
    row.issues.push('圖檔無法解碼')
    row.file=null
  }
}
async function measure(spec) {
  const rows=[]
  const {id,group,lang}=spec
  const action=group==='actions', atlas=group==='products'||group==='categories'
  for (const width of action?[1440]:atlas?widths.slice(0,3):widths) {
    const [wp,site]=sets.map(set=>capture(spec,width,set))
    const expectedMix=group==='products'||(group==='screens'&&(/^(home|catalog|product|news|contact|story)(-|$)/).test(id))
    const mix=action || (lang==='zh' && (wp.boxes ? !!wp.boxes['#mast'] : expectedMix))
    const pixels=mix && wp.file && site.file
    const [a,b]=await Promise.all([wp,site].map(side=>decode(side,width,atlas ? 0.45 : 1,pixels)))
    if(wp.path&&site.path&&wp.path!==site.path) site.issues.push('兩站路徑不同')
    const complete=!!(wp.file&&site.file&&wp.finished&&site.finished&&wp.height&&site.height &&
      ![...wp.issues,...site.issues].includes('量測未完成'))
    const row={...spec,width,wp,site,complete,mix}
    if(complete) {
      row.delta=site.height-wp.height
      if(mix&&a&&b) {
        const limit=Math.min(wp.boxes?.['#footer']?.[1],site.boxes?.['#footer']?.[1])
        row.color=difference(a,b,limit)
        if(wp.boxes&&site.boxes) {
          row.shifted=[...new Set([...Object.keys(wp.boxes),...Object.keys(site.boxes)])]
            .filter(key=>String(wp.boxes[key])!==String(site.boxes[key]))
        }
      }
    }
    rows.push(row)
  }
  return rows
}
// Keep decoding bounded even on machines with a large libuv pool.
const rows=[]
for(let i=0;i<specs.length;i+=3) {
  const batch=await Promise.all(specs.slice(i,i+3).map(measure))
  rows.push(...batch.flat())
}
const problems=r=>r.wp.issues.length||r.site.issues.length
function totals(data) {
  const pairs=data.filter(r=>r.complete)
  const mix=pairs.filter(r=>r.color)
  return {expected:data.length,wp:data.filter(r=>r.wp.file&&r.wp.finished).length,site:data.filter(r=>r.site.file&&r.site.finished).length,
    pairs:pairs.length,missing:data.length-pairs.length,flagged:pairs.filter(problems).length,
    wpOverflow:data.some(r=>r.wp.overflow!=null)?data.filter(r=>r.wp.overflow>0).length:null,
    siteOverflow:data.some(r=>r.site.overflow!=null)?data.filter(r=>r.site.overflow>0).length:null,
    mix:mix.length,equalHeight:mix.filter(r=>r.delta===0).length,boxChanges:mix.filter(r=>r.shifted?.length).length,
    maxHeightChange:mix.length?Math.max(...mix.map(r=>Math.abs(r.delta))):null,
    meanChangedPct:mix.length?round(mix.reduce((sum,r)=>sum+r.color.changedPct,0)/mix.length):null}
}
const summary=Object.fromEntries(Object.keys(labels).map(group=>[group,totals(rows.filter(r=>r.group===group))]))
const report={generated:new Date().toISOString(),target,hosts,labels,summary,rows}
const scope='53570 的中文 Mix 頁面可核對版面與色差。英文版和原站仍使用舊版的中文分類、搜尋、隱私及 404 頁已改套新版，僅供內容與結構對照。'
const caveat='原站使用測試聯絡資料。地址、信箱、詢價同意欄的換行，以及照片或輪播畫面差異都會影響結果。'
const method='高度以 CSS px 計，差值為 Astro 減原站。JPEG 從左上角對齊，只計重疊範圍。任一 RGB 通道相差逾 24 即計入差異比例，平均色差為三通道絕對差平均值（0–255）。這些數字僅供定位，不能取代逐頁目視驗收。'
const time=new Date(report.generated).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false})
const link=r=>'comparison.html#'+r.group+'/'+r.key+'/'+r.width
const md=['# 嘉林藥品畫面比對','',time+'（台北） · [離線對照頁](comparison.html) · [完整數據](comparison.json)','',
  '原站 '+hosts.wp+'，Astro '+hosts.site+'。'+scope,'',caveat,'',method,'',
  '| 範圍 | 原站圖 | Astro 圖 | 已配對／預計 | 缺項 | 配對有異常 | 溢出（原／新） |',
  '|---|---:|---:|---:|---:|---:|---:|']
for(const [key,s] of Object.entries(summary)) md.push('| '+labels[key]+' | '+[s.wp,s.site,s.pairs+'／'+s.expected,s.missing,s.flagged,
  key==='actions'?'—':(s.wpOverflow??'—')+'／'+(s.siteOverflow??'—')].join(' | ')+' |')
md.push('','主要頁面包含產品與分類範例。產品與分類另存 45% 圖檔，頁高沿用原始量測。互動畫面為桌機視窗截圖。預期的 404 回應不列入異常。','',
  '## 中文 Mix 全頁截圖','',
  '各格為「頁高差 px／差異像素 %」，點選可定位截圖。','',
  '| 頁面 | '+widths.join(' | ')+' |','|---|---:|---:|---:|---:|')
for (const s of specs.filter(s=>s.group==='screens'&&s.lang==='zh')) {
  const matched=rows.filter(r=>r.group===s.group&&r.key===s.key)
  if(!matched.some(r=>r.mix)) continue
  md.push('| '+s.title+' | '+matched.map(r=>'['+(r.color?signed(r.delta)+'／'+r.color.changedPct:'待補')+']('+link(r)+')').join(' | ')+' |')
}
md.push('','## 中文產品與版面檢查','')
for (const w of widths.slice(0,3)) {
  const list=rows.filter(r=>r.group==='products'&&r.lang==='zh'&&r.width===w)
  const s=totals(list)
  const high=list.filter(r=>r.color).sort((a,b)=>b.color.changedPct-a.color.changedPct)[0]
  md.push('- '+w+' px 已配對 '+s.pairs+'／'+s.expected+' 組'+(high?'，等高 '+s.equalHeight+' 組，最大高度差 '+s.maxHeightChange+' px，平均差異像素 '+s.meanChangedPct+'%。[差異最高的品號 '+high.id+']('+link(high)+')':'。'))
}
const shifted=rows.filter(r=>r.shifted?.length)
md.push('','主要頁面中，中文 Mix 的可見區塊座標或尺寸有變動 '+shifted.length+' 組。'+shifted.map(r=>'['+r.title+' '+r.width+']('+link(r)+')').join('、'))
const home=rows.filter(r=>r.key==='zh-home'&&r.color)
if(home.length) md.push('','首頁在 '+home.map(r=>r.width).join('、')+' px 的頁尾前差異比例依序為 '+home.map(r=>r.color.beforeFooterPct==null?'待補':r.color.beforeFooterPct+'%').join('、')+'。')
const articles=rows.filter(r=>r.mix&&r.color&&(r.id==='news'||r.id.startsWith('story')))
if(articles.length) md.push('', '最新消息與內文共有 '+articles.length+' 組中文截圖，其中 '+articles.filter(r=>r.color.beforeFooterPct===0).length+' 組在頁尾之前的差異比例為 0%（四捨五入至小數第三位）。')
if(shifted.some(r=>r.id==='contact')) md.push('','聯絡頁請核對同意欄和公司地址的換行位置。兩站聯絡資料不同，換行會連帶改變下方區塊的高度或起點。')
if(shifted.some(r=>r.id==='product')) md.push('','產品 70 請核對相關產品區的品牌、規格與加入詢價按鈕，並對照頁尾的起點。')
const interactive=rows.filter(r=>r.group==='actions')
md.push('','桌機互動畫面差異比例為 '+interactive.map(r=>'['+r.title+']('+link(r)+') '+(r.color?r.color.changedPct+'%':'待補')).join('、')+'。')
for (const [label,list] of [['擷取或版面異常',rows.filter(r=>r.complete&&problems(r))],['未完整配對',rows.filter(r=>!r.complete)]]) {
  if(list.length) md.push('',label+' '+list.length+' 組，前五筆為 '+list.slice(0,5).map(r=>'['+r.key+' '+r.width+']('+link(r)+')').join('、')+'。')
}

// Keep the reader independent of an HTTP server, frameworks and font CDNs.
function reader({rows,summary,labels,hosts}) {
  const $=id=>document.getElementById(id)
  const set=(id,value)=>$(id).textContent=value
  const devices={1440:'桌機',820:'平板',390:'手機',320:'小手機'}
  const groups=Object.keys(labels)
  const group=$('group'), query=$('query'), page=$('page'), lang=$('lang'), width=$('width')
  const options=(el,items,selected)=>{
    el.replaceChildren(...items.map(([id,title])=>new Option(title,id,false,String(id)===String(selected))))
  }
  const route=r=>r.group+'/'+r.key+'/'+r.width
  const initial=rows.find(r=>route(r)===location.hash.slice(1))||rows.find(r=>r.key==='zh-home')||rows[0]
  options(group,groups.map(g=>[g,labels[g]+'（'+new Set(rows.filter(r=>r.group===g).map(r=>r.id)).size+'）']),initial.group)
  lang.value=initial.lang
  let current=initial, overlay=false, viewportWidth=initial.width
  const fmt=x=>x==null?'—':x>0?'+'+x:String(x)
  function anchor(url,title) {
    const a=document.createElement('a')
    a.href=url
    a.textContent=title
    a.target='_blank'
    a.rel='noopener noreferrer'
    return a
  }
  function drawMode() {
    const stacked=overlay&&!$('overlay').disabled
    $('stage').classList.toggle('stack',stacked)
    $('blend').hidden=!stacked
    $('overlay').setAttribute('aria-pressed',String(stacked))
    $('split').setAttribute('aria-pressed',String(!stacked))
    $('stage').style.setProperty('--opacity',$('opacity').value/100)
    set('amount',$('opacity').value+'%')
  }
  function show() {
    const r=current
    const ready=!!r
    $('empty').hidden=ready
    $('comparison').hidden=!ready
    $('prev').disabled=page.selectedIndex<1
    $('next').disabled=!ready||page.selectedIndex>=page.options.length-1
    page.disabled=!ready
    set('position',(page.selectedIndex+1)+' / '+page.options.length)
    if(!r) return
    const ref='#'+route(r)
    if(location.hash!==ref) history.replaceState(null,'',ref)
    document.title=r.title+' · '+r.width+' px｜嘉林藥品畫面比對'
    const isAtlas=r.group==='products'||r.group==='categories'
    set('kind',r.mix?'中文 Mix':'舊版改套新版')
    set('name',r.title)
    set('size',r.group==='actions'?'視窗截圖':isAtlas?'45% 縮圖':'全尺寸截圖')
    set('delta',r.delta==null||r.group==='actions'?'—':fmt(r.delta)+' px')
    set('color',r.color?r.color.changedPct+'%':r.mix?'待補':'不適用')
    set('mean',r.color?r.color.mae:'—')
    set('before',r.color?.beforeFooterPct==null?'—':r.color.beforeFooterPct+'%')
    set('first',r.color?.firstRow==null?'—':r.color.firstRow+' px')
    set('shifted',r.shifted?r.shifted.join('、')||'無變動':'—')
    const warning=[]
    const imgs=[]
    for (const key of ['wp','site']) {
      const side=r[key], name=key==='wp'?'原站':'Astro'
      const pic=$(key+'Shot')
      pic.replaceChildren()
      $(key+'Link').replaceChildren()
      $(key+'Path').replaceChildren()
      set(key+'Size',side.height!=null?r.width+' × '+side.height+' px':'尚無尺寸')
      set(key+'Check',side.overflow==null?'—':side.overflow+' px')
      set(key+'Date',side.finished?new Date(side.finished).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false}):'—')
      set(key+'Http',side.status??'—')
      if(side.path) {
        const url=hosts[key]+side.path
        let label=url
        try { label=decodeURIComponent(url) } catch {}
        $(key+'Path').append(anchor(url,label))
      }
      if(side.issues.length) warning.push(name+' '+side.issues.join('、'))
      if(side.file) {
        const img=new Image()
        img.alt=name+' '+r.title+' '+r.width+' px'
        if(side.px) [img.width,img.height]=side.px
        img.onerror=()=>{
          if(r!==current) return
          pic.textContent='無法讀取 '+side.file+'，請確認資料夾位置。'
          $('overlay').disabled=true
          set('warning','本機圖檔缺漏或已移動，請重新產生比對資料。')
          $('warning').hidden=false
          drawMode()
        }
        img.src=side.file
        imgs.push(img)
        pic.append(img)
        $(key+'Link').append(anchor(side.file,'開啟原圖'))
        $(key+'File').replaceChildren(anchor(side.file,side.file+' · '+side.px.join(' × ')))
      } else {
        pic.textContent='尚無'+name+'截圖'
        set(key+'File','—')
      }
    }
    $('warning').hidden=!warning.length
    set('warning',warning.join('　／　'))
    $('overlay').disabled=imgs.length!==2
    const shotWidth=Math.max(...imgs.map(i=>Number(i.getAttribute('width'))),1)
    $('comparison').style.setProperty('--shot',shotWidth+'px')
    $('comparison').style.setProperty('--pair',Math.max(700,shotWidth*2+16)+'px')
    $('boxes').replaceChildren()
    const keys=[...new Set([...Object.keys(r.wp.boxes||{}),...Object.keys(r.site.boxes||{})])]
    $('boxTable').hidden=!r.mix||!keys.length
    for(const id of keys) {
      const row=$('boxes').insertRow()
      if(r.shifted?.includes(id)) row.className='changed'
      for(const t of [id,r.wp.boxes?.[id]?.join(' · '),r.site.boxes?.[id]?.join(' · ')]) row.insertCell().textContent=t||'—'
    }
    drawMode()
  }
  function choose() {
    current=rows.find(r=>r.group===group.value&&r.id===page.value&&r.lang===lang.value&&r.width===Number(width.value))
    show()
  }
  function reload(preferred=current?.id) {
    const pool=rows.filter(r=>r.group===group.value)
    const action=group.value==='actions'
    lang.disabled=action
    if(action) lang.value='zh'
    const widths=[...new Set(pool.map(r=>r.width))]
    options(width,widths.map(w=>[w,devices[w]+' '+w+' px']),viewportWidth)
    width.disabled=widths.length<2
    const term=query.value.trim().toLowerCase()
    const list=pool.filter(r=>r.lang===lang.value&&r.width===Number(width.value)&&
      (!term||[r.title,r.id,r.wp.path,r.site.path].join(' ').toLowerCase().includes(term)))
    if(term) list.sort((a,b)=>Number(b.id===term)-Number(a.id===term))
    options(page,list.map(r=>[r.id,r.title+(r.complete?'':' · 待補')]),preferred)
    choose()
  }
  group.onchange=()=>{query.value='';reload('')}
  lang.onchange=()=>{query.value='';reload()}
  width.onchange=()=>{viewportWidth=Number(width.value);reload()}
  query.oninput=()=>reload('')
  page.onchange=choose
  $('prev').onclick=()=>{page.selectedIndex--;choose()}
  $('next').onclick=()=>{page.selectedIndex++;choose()}
  $('overlay').onclick=()=>{overlay=true;drawMode()}
  $('split').onclick=()=>{overlay=false;drawMode()}
  $('opacity').oninput=drawMode
  window.addEventListener('hashchange',()=>{
    const match=rows.find(r=>route(r)===location.hash.slice(1))
    if(match) {
      query.value=''
      group.value=match.group
      lang.value=match.lang
      viewportWidth=match.width
      reload(match.id)
    }
  })
  for(const key of groups) {
    const s=summary[key], tr=$('summary').insertRow()
    for(const t of [labels[key],s.pairs+' / '+s.expected,s.missing,s.flagged,key==='actions'?'—':(s.wpOverflow??'—')+' / '+(s.siteOverflow??'—')]) tr.insertCell().textContent=t
  }
  reload()
}
const html=`<!doctype html>
<html lang="zh-Hant-TW">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>嘉林藥品畫面比對</title>
<style>
*{box-sizing:border-box}
:root{--ink:#122e3e;--muted:#49606d;--accent:#08577a;--line:#c7d5db;--surface:#eff4f6;--gap:clamp(16px,2.7vw,52px);font-family:system-ui,"Microsoft JhengHei",sans-serif;font-size:15px;line-height:1.55;color:var(--ink);background:var(--surface);font-variant-numeric:tabular-nums}
body,h1,h2,p,figure,dl,dd{margin:0}
[hidden]{display:none!important}
header,.bar,.line,.pair,.seg,summary,nav,details .meta{display:flex;align-items:center;gap:16px}
header,.bar,.line{justify-content:space-between;flex-wrap:wrap}
header{padding:18px var(--gap);color:white;background:var(--ink)}
header a{color:#e3f4fc}header small{color:#b6cdd8}
h1{font-size:21px;letter-spacing:.02em}h2{font-size:20px;overflow-wrap:anywhere}
a{color:var(--accent);text-underline-offset:4px;text-decoration-thickness:1px;overflow-wrap:anywhere}
a:hover{text-decoration-thickness:2px}
nav,small,.minor,dt{font-size:13px}
small,dt,.minor{color:var(--muted)}
main{padding:0 var(--gap) 60px}
label{display:grid;gap:6px;font-size:13px;color:var(--muted);min-width:0}
button,input,select{font:inherit;font-size:15px;color:var(--ink);min-width:0;min-height:40px;border:1px solid #a8bec8;border-radius:5px;padding:6px 10px;background:#fff}
button,select,summary,input[type=range]{cursor:pointer}
select,input[type=search]{width:100%}
button{font-weight:600;white-space:nowrap}
:focus-visible{outline:3px solid #1884aa;outline-offset:3px}
button:hover:not(:disabled),select:hover:not(:disabled),input[type=search]:hover{border-color:var(--accent)}
button:hover:not(:disabled,[aria-pressed=true]){background:#f0f9fd}
button[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:white}
button:disabled,select:disabled{cursor:default;opacity:.55}
button:active:not(:disabled){transform:translateY(1px)}
.filters{padding:20px 0;display:grid;align-items:end;gap:12px;grid-template-columns:1.1fr 1.2fr minmax(200px,2.3fr) .8fr 1fr auto}
.paging{display:flex;align-items:center;gap:10px}.paging button{font-size:19px;line-height:1;min-width:40px}.paging small{min-width:58px;text-align:center}
.line{gap:12px;background:white;border:1px solid var(--line);padding:14px 18px}
.line>div{min-width:0;flex-wrap:wrap;gap:10px}
#kind{color:var(--accent);font-size:13px;font-weight:700;border-right:1px solid var(--line);padding-right:12px}
dl{display:flex;flex-wrap:wrap;gap:12px 28px}dd{font-weight:600}
.line dl div{display:flex;gap:8px;align-items:baseline}
details{border:1px solid var(--line);border-top:none;padding:0 18px;background:white}
summary{display:list-item;padding:10px 0;color:var(--accent);font-size:14px;font-weight:600}
details .meta{align-items:start;gap:20px 42px;flex-wrap:wrap;padding:14px 0;border-top:1px solid var(--line)}
details .meta>div{flex:1 1 320px;min-width:0}
details p{margin:6px 0;font-size:14px;color:var(--muted)}
details dl{gap:10px 24px}
table{border-collapse:collapse;width:100%;font-size:13px;line-height:1.7}
th,td{text-align:left;padding:6px;border-bottom:1px solid var(--line)}
th{font-weight:600;color:var(--muted)}
.changed,#warning{color:#853c0c;background:#fff2df}
#warning{padding:10px 16px;border-left:3px solid #a94c0c}
.bar{padding:12px 0;position:sticky;top:0;background:var(--surface);z-index:2;gap:12px}
.bar .pair{gap:10px}
.seg{gap:0}.seg button{padding:6px 20px;border-radius:5px 0 0 5px}.seg button+button{border-radius:0 5px 5px 0}
input[type=range]{accent-color:var(--accent);padding:0;width:clamp(90px,15vw,280px);margin:0}
#amount{min-width:38px}
#titles,#stage{display:grid;gap:16px;grid-template-columns:repeat(2,minmax(0,1fr));align-items:stretch;max-width:var(--pair);margin-inline:auto}
#titles>div{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 12px;padding:10px 14px;background:#fff;border:1px solid var(--line);border-bottom:2px solid var(--accent)}
#titles span:last-child{margin-left:auto;font-size:14px}
#stage>div{width:100%;max-width:max(275px,var(--shot));margin-inline:auto;text-align:center;overflow-wrap:anywhere;color:var(--muted)}
img{width:100%;height:auto;display:block;box-shadow:0 1px 4px #17304514}
#stage.stack{grid-template-columns:1fr;isolation:isolate}
.stack>div{grid-area:1/1}
.stack #siteShot{opacity:var(--opacity);background:var(--surface)}
#empty{padding:40px;background:white;border:1px solid var(--line);text-align:center}
@media(max-width:1150px){
.filters{grid-template-columns:1fr 1.3fr 1fr auto}
.pick{grid-column:3/-1}.paging{grid-column:3/-1;justify-content:end}.line dl{gap:10px 18px}
}
@media(max-width:700px){
header{gap:8px;padding-block:13px}h1{font-size:19px}h2{font-size:17px}
header small,.bar>.minor{display:none}
.filters{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding:14px 0}.pick,.paging{grid-column:1/-1}
.paging{justify-content:center}.paging button{min-width:70px}
.line,details{padding-inline:12px}.line{gap:8px}.line dl{font-size:14px;gap:4px 14px}.line dl div{gap:4px}
.bar{gap:8px}.bar .pair{gap:6px}.seg button{padding:6px 12px}
#titles,#stage{gap:8px}#titles>div{padding:8px;display:grid;gap:3px;font-size:14px;grid-template-rows:1fr auto auto}#titles span:last-child{margin-left:0}
#titles small{font-size:12px}th,td{padding:4px 2px;font-size:12px}
}
@media(max-width:365px){
#titles strong{font-size:13px}
.bar .pair{width:100%;justify-content:space-between}.bar input[type=range]{flex:1}
}
</style>
<header>
<div class="pair"><h1>嘉林藥品　畫面比對</h1><small>${time}（台北）</small></div>
<nav aria-label="比對資料"><a href="comparison.md" target="_blank">摘要表</a><a href="comparison.json" target="_blank">完整數據</a></nav>
</header>
<main>
<div class="filters">
<label>範圍<select id="group"></select></label>
<label>快速查找<input type="search" id="query" placeholder="品號、名稱或路徑"></label>
<label class="pick">頁面<select id="page"></select></label>
<label>語言<select id="lang"><option value="zh">繁體中文</option><option value="en">英文</option></select></label>
<label>裝置寬度<select id="width"></select></label>
<div class="paging"><button id="prev" aria-label="上一頁">←</button><small id="position"></small><button id="next" aria-label="下一頁">→</button></div>
</div>
<p id="empty" hidden>找不到符合的頁面。請變更關鍵字或清除搜尋。</p>
<section id="comparison">
<div class="line" aria-live="polite">
<div class="pair"><span id="kind"></span><h2 id="name"></h2><small id="size"></small></div>
<dl><div><dt>頁高差</dt><dd id="delta"></dd></div><div><dt>差異像素</dt><dd id="color"></dd></div><div><dt>平均色差</dt><dd id="mean"></dd></div></dl>
</div>
<p id="warning" role="status" hidden></p>
<details>
<summary>查看原文網址、截圖路徑與量測說明</summary>
<div class="meta">
${['wp','site'].map((key,i)=>`<div>
<strong>${i?'Astro':'WordPress 原站'}</strong>
<p id="${key}Path"></p><p id="${key}File"></p>
<dl>
<div><dt>水平溢出</dt><dd id="${key}Check"></dd></div>
<div><dt>HTTP</dt><dd id="${key}Http"></dd></div>
<div><dt>擷取時間（台北）</dt><dd id="${key}Date"></dd></div>
</dl></div>`).join('')}
</div>
<div class="meta">
<div><dl><div><dt>頁尾前差異</dt><dd id="before"></dd></div><div><dt>首個差異超過 5% 的像素列</dt><dd id="first"></dd></div><div><dt>位置或尺寸變動</dt><dd id="shifted"></dd></div></dl>
<p>${scope}</p><p>${caveat}</p><p>${method}</p>
<p>產品及分類截圖採 45% 比例。檔案路徑相對於本頁。開啟原文網址需啟動對應的本機站台。</p>
</div>
<div><table id="boxTable"><thead><tr><th>區塊</th><th>原站 x · y · 寬 · 高</th><th>Astro x · y · 寬 · 高</th></tr></thead><tbody id="boxes"></tbody></table>
<table><thead><tr><th>範圍</th><th>已配對</th><th>待補</th><th>異常</th><th>溢出 原／新</th></tr></thead><tbody id="summary"></tbody></table></div>
</div>
</details>
<div class="bar">
<div class="seg" aria-label="顯示方式"><button id="split" aria-pressed="true">並排</button><button id="overlay" aria-pressed="false">疊圖</button></div>
<label id="blend" class="pair" hidden>Astro 不透明度<input id="opacity" type="range" value="50" min="0" max="100"><output id="amount" for="opacity"></output></label>
<span class="minor">截圖頂端對齊，保留各自長寬比</span>
</div>
<div id="titles">
<div><strong>WordPress · 53570</strong><small id="wpSize"></small><span id="wpLink"></span></div>
<div><strong>Astro · ${target==='site'?4601:4602}</strong><small id="siteSize"></small><span id="siteLink"></span></div>
</div>
<div id="stage"><div id="wpShot"></div><div id="siteShot"></div></div>
</section>
</main>
<script>(${reader.toString()})(${JSON.stringify(report).replaceAll('<','\\u003c')})</script>
</html>`
writeFileSync(evidence('comparison.json'),JSON.stringify(report,null,2)+'\n')
writeFileSync(evidence('comparison.md'),md.join('\n')+'\n')
writeFileSync(evidence('comparison.html'),html)
console.table(summary)
console.log('evidence/comparison.html · '+((performance.now()-start)/1000).toFixed(2)+' s')
