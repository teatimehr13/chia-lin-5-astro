import {createElement as h, useLayoutEffect, useState, useEffect} from 'react'
import {usePublished} from '../admin2a/options.mjs'

export function Topic({id, label, value, onChange}) {
  const {list, refresh} = usePublished('news_categories')
  const [legacy, setLegacy] = useState('')
  const [manage, setManage] = useState(false)
  // A field widget sees only its own value. Read the hidden, original
  // repeater when this widget renders, including historical revisions.
  useLayoutEffect(() => { setLegacy(document.getElementById('field-topics.0.key')?.value ?? '') })
  useEffect(() => {
    if (!manage) return
    const update = () => { setManage(false); refresh() }
    window.addEventListener('focus', update, {once:true})
    return () => window.removeEventListener('focus', update)
  }, [manage])
  const key = value || legacy || '-'
  const rows = (list || []).filter(t => t.slug !== '-' && /^[\p{L}\p{M}\p{N}_-]+$/u.test(t.slug))
  const missing = key !== '-' && !rows.some(t => t.slug === key)
  return h('div', {'data-cl-topics':'', 'data-raw':value ?? ''},
    h('label', {htmlFor:id}, label),
    h('select', {id, value:key, disabled:!list, onChange:e => onChange(e.target.value)},
      h('option', {value:'-'}, '未分類'),
      rows.map(t => h('option', {key:t.slug,value:t.slug}, t.title_zh)),
      missing && h('option',{value:key,disabled:true}, list ? '目前未發布（'+key+'）' : key)),
    h('button', {type:'button',disabled:list===null,onClick:refresh}, '重新讀取'),
    h('a', {href:'/_emdash/admin/content/news_categories',target:'_blank',rel:'noopener',onClick:()=>setManage(true)}, '管理消息分類 ↗'),
    list === false && h('span', {role:'alert'}, '無法讀取分類，原選擇仍保留。'),
    list === null && h('span', {role:'status'}, '正在載入分類…'),
    !value && legacy && h('span', null, '沿用原稿分類'))
}
