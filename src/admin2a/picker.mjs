import {createElement as h, useEffect} from 'react'
import {lineage} from '../sorting/rank.ts'
import {usePublished} from './options.mjs'

const button = (label, click, props) => h('button', {type:'button', onClick:click, ...props}, label)

export function Picker({id, label, value, onChange, categoryId, onReady}) {
  const field = id.slice('field-'.length)
  const {list, refresh} = usePublished('product_categories')
  // A failed read also settles the picker so its retry action is reachable.
  useEffect(()=>{if (list !== null) onReady?.(true)},[list,onReady])
  const selected = value ?? []
  if (!Array.isArray(selected) || !selected.every(v=>typeof v === 'string'))
    return h('p', {role:'alert'}, label+'格式異常，請先核對原稿。')
  const index = new Map((list || []).map(item=>[item.group,item]))
  const self = categoryId ?? location.pathname.split('/').filter(Boolean).at(-1)
  const describe = item => lineage(item,r=>index.get(r.parent?.[0])).reverse().map(r=>r.title_zh).join(' › ')
  const allowed = item => {
    if (!item.group || selected.includes(item.group)) return false
    // A category cannot become a child of itself or its descendants.
    const seen = new Set()
    for (let row=item; row; row=index.get(row.parent?.[0])) {
      if (row.id === self || seen.has(row.group)) return false
      seen.add(row.group)
    }
    return true
  }
  const choices = (list || []).filter(item=>selected.includes(item.group) || allowed(item))
  return h('div',{'data-cl-picker':field},h('label',{htmlFor:id},'上層分類'),
    h('select',{id,disabled:!list,value:selected[0] || '',onChange:e=>onChange(e.target.value ? [e.target.value] : [])},
      h('option',{value:''},list===null?'正在載入…':'無上層分類（主分類）'),
      selected[0] && !index.has(selected[0]) && h('option',{value:selected[0],disabled:true},list?'原分類已失效，請重選':'正在載入…'),
      choices.map(item=>h('option',{key:item.group,value:item.group,'data-slug':item.slug},describe(item)))),
    list === false && button('讀取失敗，重新讀取',refresh))
}
