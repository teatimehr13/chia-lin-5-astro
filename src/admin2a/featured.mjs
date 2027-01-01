import {createElement as h,useState,useEffect,useLayoutEffect,useRef} from 'react'
import {usePublished} from './options.mjs'
import {Featured} from '../sorting/Featured'
import './featured.css'

const button=(title,onClick,props)=>h('button',{type:'button',onClick,...props},title)
const norm=s=>s.normalize('NFKC').toLowerCase().trim()
function photo(item){
  const image=item.gallery?.[0]?.photo||item.photo
  const key=image?.meta?.storageKey||image?.storageKey
  const src=key?'/_emdash/api/media/file/'+key:image?.url||image?.src
  if(!src)return null
  try{
    const u=new URL(src,location.href)
    if(u.origin===location.origin&&u.pathname.startsWith('/_emdash/api/media/file/'))
      return h('img',{src:u.href,alt:'',loading:'lazy'})
  }catch{}
  return null
}

export function FeaturedPicker({value,onChange}){
  const {list,refresh}=usePublished('products',true)
  const [en,language]=useState(false)
  const [query,search]=useState('')
  const [checked,check]=useState([])
  const [open,setOpen]=useState(false)
  const root=useRef(null), dialog=useRef(null)
  useEffect(()=>{
    const form=root.current?.closest('form')
    if(!form)return
    const sync=()=>language(form.dataset.clLang==='en')
    sync()
    form.addEventListener('cl-language',sync)
    return ()=>form.removeEventListener('cl-language',sync)
  },[])
  useLayoutEffect(()=>{
    if(open && dialog.current && !dialog.current.open) dialog.current.showModal()
  },[open])
  const selected=value??[]
  if(!Array.isArray(selected)||!selected.every(v=>typeof v==='string'))
    return h('p',{role:'alert'},'精選品項格式異常，請核對原稿。')
  const index=new Map((list||[]).map(p=>[p.group,p]))
  const title=p=>en&&p.title_en||p.title_zh
  const spec=p=>en&&p.specification_en||p.specification_zh
  const label=id=>index.has(id)?[index.get(id).code,title(index.get(id))].join(' · '):list?'已失效，請移除或重選':'正在載入…'
  const detail=id=>{
    const p=index.get(id)
    if(!p)return h('span',null,label(id))
    return h('span',{className:'cl-item'},photo(p),
      h('span',null,title(p),h('small',null,['品號 '+p.code,p.nhi&&'健保碼 '+p.nhi].filter(Boolean).join('　'))),
      h('span',{className:'cl-spec'},spec(p)))
  }
  const move=(i,j)=>{
    const next=selected.slice()
    next.splice(j,0,...next.splice(i,1))
    onChange(next)
  }
  const choices=open&&list?list.filter(p=>p.group&&!selected.includes(p.group)&&
    norm([p.code,p.title_zh,p.title_en,p.specification_zh,p.specification_en,p.nhi,p.slug].join(' ')).includes(norm(query))):[]
  return h('div',{ref:root,'data-cl-picker':'featured'},
    h('div',{className:'cl-feat-head'},h('strong',null,'精選品項'),h('span',{'aria-live':'polite'},'已選 '+selected.length+' 件'),
      button('＋ 加入商品',()=>{search('');check([]);setOpen(true)},{disabled:!list})),
    list===false&&h('p',{role:'alert'},'讀取失敗，已保留原選擇。',button('重新讀取',refresh)),
    h('div',{className:'cl-feat-columns'},...['順位','商品','規格','操作'].map(t=>h('span',{key:t},t))),
    h(Featured,{selected,move,disabled:!list,label,detail,remove:id=>onChange(selected.filter(k=>k!==id))}),
    h('dialog',{ref:dialog,'aria-label':'加入商品',onClose:()=>setOpen(false)},
      h('header',null,h('strong',null,'加入商品'),button('×',()=>dialog.current.close(),{'aria-label':'關閉'})),
      h('input',{type:'search',value:query,'aria-label':'搜尋商品',placeholder:'搜尋品名、品號、規格或健保碼',
        onChange:e=>search(e.target.value),onKeyDown:e=>{if(e.key==='Enter')e.preventDefault()}}),
      h('div',{'data-cl-choices':''},!choices.length&&h('p',null,'沒有符合的可選商品'),
        choices.map(p=>h('label',{key:p.group},h('input',{type:'checkbox','data-choice':p.group,checked:checked.includes(p.group),
          onChange:e=>check(e.target.checked?[...checked,p.group]:checked.filter(k=>k!==p.group))}),detail(p.group)))),
      h('footer',null,h('span',{'aria-live':'polite'},'已勾選 '+checked.length+' 件'),
        button('取消',()=>dialog.current.close()),
        button('加入精選',()=>{onChange([...new Set([...selected,...checked])]);dialog.current.close()},{disabled:!checked.length}))))
}
