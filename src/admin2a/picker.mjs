import {createElement as h, useState} from 'react'
import {lineage} from '../sorting/rank.ts'
import {Featured} from '../sorting/Featured'
import {usePublished} from './options.mjs'

const normalize = text => text.normalize('NFKC').toLowerCase().trim()
const button = (label, click, props) => h('button', {type:'button', onClick:click, ...props}, label)

export function Picker({id, label, value, onChange}) {
  const field = id.slice('field-'.length)
  const single = field === 'parent'
  const products = field === 'related' || field === 'featured'
  const [open, expand] = useState(false)
  const load = single || open || !!value?.length
  const {list, refresh} = usePublished(products ? 'products' : 'product_categories', load)
  const [query, search] = useState('')
  const selected = value ?? []
  if (!Array.isArray(selected) || !selected.every(v=>typeof v === 'string'))
    return h('p', {role:'alert'}, label+'格式異常，請先核對原稿。')
  const index = new Map((list || []).map(item=>[item.group,item]))
  const self = location.pathname.split('/').filter(Boolean).at(-1)
  const describe = item => {
    const path = () => lineage(item,r=>index.get(r.parent?.[0])).reverse().map(r=>r.title_zh)
    return products ? [item.code, item.title_zh, item.specification_zh, item.nhi].filter(Boolean).join(' · ')
      : path().join(' › ')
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
  if (single) {
    const choices = (list || []).filter(item=>selected.includes(item.group) || allowed(item))
    return h('div',{'data-cl-picker':field},h('label',{htmlFor:id},'上層分類'),
      h('select',{id,disabled:!list,value:selected[0] || '',onChange:e=>onChange(e.target.value ? [e.target.value] : [])},
        h('option',{value:''},'無上層分類（主分類）'),
        selected[0] && !index.has(selected[0]) && h('option',{value:selected[0],disabled:true},list?'原分類已失效，請重選':'正在載入…'),
        choices.map(item=>h('option',{key:item.group,value:item.group,'data-slug':item.slug},describe(item)))),
      list === false && button('讀取失敗，重新讀取',refresh))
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
    h(Featured,{selected,move,disabled:!list,remove:group=>onChange(selected.filter(g=>g!==group)),
      label:group=>index.has(group) ? describe(index.get(group)) : (list ? '已失效，請移除或重選 · ' : '')+group}),
    h('details',{onToggle:e=>expand(e.currentTarget.open)},
      h('summary',null, single ? '選擇或更換上層分類' : '加入商品'),
      h('input',{id, type:'search',value:query, disabled:!list, onChange:e=>search(e.target.value),
        onKeyDown:e=>{if (e.key==='Enter') e.preventDefault()},
        placeholder:products ? '搜尋品名、品號、規格或健保碼' : '搜尋分類名稱或代稱'}),
      list && h('p',{role:'status'},choices.length ? '可選 '+choices.length+' 項' : '沒有符合的可選項目'),
      h('div',{'data-cl-choices':''},choices.map(item => button(describe(item),
        ()=>onChange(single ? [item.group] : [...selected,item.group]), {key:item.group,'data-choice':item.group})))))
}
