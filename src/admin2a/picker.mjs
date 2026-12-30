import {createElement as h, useState} from 'react'
import {usePublished} from './options.mjs'

const normalize = text => text.normalize('NFKC').toLowerCase().trim()
const button = (label, click, props) => h('button', {type:'button', onClick:click, ...props}, label)

export function Picker({id, label, value, onChange}) {
  const field = id.slice('field-'.length)
  const single = field === 'parent'
  const products = field === 'related' || field === 'featured'
  const [open, expand] = useState(false)
  const load = open || !!value?.length
  const {list, refresh} = usePublished(products ? 'products' : 'product_categories', load)
  const [query, search] = useState('')
  const selected = value ?? []
  if (!Array.isArray(selected) || !selected.every(v=>typeof v === 'string'))
    return h('p', {role:'alert'}, label+'格式異常，請先核對原稿。')
  const index = new Map((list || []).map(item=>[item.group,item]))
  const self = location.pathname.split('/').filter(Boolean).at(-1)
  const describe = item => {
    const parent = !products && index.get(item.parent?.[0])
    return products ? [item.code, item.title_zh, item.specification_zh, item.nhi].filter(Boolean).join(' · ')
      : [parent?.title_zh, item.title_zh].filter(Boolean).join(' › ')+'（'+item.slug+'）'
  }
  const allowed = item => {
    if (!item.group || selected.includes(item.group)) return false
    if (field === 'related') return item.id !== self
    if (!single) return true
    // A category cannot become a child of itself or its descendants.
    const seen = new Set()
    for (let row=item; row; row=index.get(row.parent?.[0])) {
      if (row.id === self || seen.has(row.group)) return false
      seen.add(row.group)
    }
    return true
  }
  const choices = (open && list || []).filter(item => allowed(item) &&
    normalize([describe(item),item.title_en,item.slug].join(' ')).includes(normalize(query)))
  const move = (i, j) => {
    const next = selected.slice()
    next.splice(j,0,...next.splice(i,1))
    onChange(next)
  }
  return h('div', {'data-cl-picker':field},
    h('div', null, h('label',{htmlFor:id},label), h('span',{'aria-live':'polite'},'已選 '+selected.length+' 項'),
      load && button('重新讀取', refresh, {disabled:list===null})),
    list === false && h('p',{role:'alert'},'讀取失敗。原選擇仍保留，請重新讀取。'),
    load && list === null && h('p',{role:'status'},'正在讀取…'),
    h('ol',null, selected.map((group,i) => {
      const item = index.get(group)
      const title = item ? describe(item) : (list ? '已失效，請移除或重選 · ' : '')+group
      return h('li',{key:group,'data-cl-group':group,'data-cl-label':item && title},
        h('span',{role:list && !item ? 'alert' : undefined},(i+1)+'. '+title),
        !single && button('上移',()=>move(i,i-1),{disabled:!list || i===0,'aria-label':'上移第 '+(i+1)+' 項'}),
        !single && button('下移',()=>move(i,i+1),{disabled:!list || i===selected.length-1,'aria-label':'下移第 '+(i+1)+' 項'}),
        button('移除',()=>onChange(selected.filter(g=>g!==group)),{disabled:!list,'aria-label':'移除第 '+(i+1)+' 項'}))
    })),
    h('details',{onToggle:e=>expand(e.currentTarget.open)},
      h('summary',null, single ? '選擇或更換上層分類' : products ? '加入商品' : '加入分類'),
      h('input',{id, type:'search',value:query, disabled:!list, onChange:e=>search(e.target.value),
        onKeyDown:e=>{if (e.key==='Enter') e.preventDefault()},
        placeholder:products ? '搜尋品名、品號、規格或健保碼' : '搜尋分類名稱或代稱'}),
      list && h('p',{role:'status'},choices.length ? '可選 '+choices.length+' 項' : '沒有符合的可選項目'),
      h('div',{'data-cl-choices':''},choices.map(item => button(describe(item),
        ()=>onChange(single ? [item.group] : [...selected,item.group]), {key:item.group,'data-choice':item.group})))))
}
