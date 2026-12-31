import { allowsEnglish, englishEnabled, hasText, missingEnglish, requirements } from './rules.mjs'

// One site_pages entry serves two independently visible routes. Keep their
// checklists separate, like the public resolver. Never count old WP IDs/URLs.
const fields = {
  products: ['商品', {
    title:'品名', ingredient:'成分', specification:'產品規格', indication:'適應症', dosage:'用法用量',
    description:'商品說明', notes:'備註', alt:'主圖替代文字', seo_title:'搜尋標題', seo_description:'搜尋摘要'
  }],
  product_categories: ['藥品分類', {title:'分類名稱'}],
  news_categories: ['消息分類', {title:'分類名稱'}],
  news: ['消息', {title:'文章標題', body:'文章內文', summary:'摘要'}],
  site_pages: ['聯絡頁', {title:'聯絡頁標題'}],
  privacy: ['隱私頁', {privacy_title:'隱私頁標題', privacy_body:'隱私權政策'}],
  site_settings: ['地址', {address:'地址'}],
  homepages: ['首頁', {
    heading:'主標題', summary:'主視覺說明', about_1:'公司簡介第一段', about_2:'公司簡介第二段',
    about_button_text:'公司簡介按鈕'
  }]
}
const repeaters = {
  slides: ['輪播', {alt:'替代文字'}],
  services: ['服務', {title:'名稱', eyebrow:'副標題', summary:'說明'}],
  regions: ['據點', {city:'地名', name:'名稱', description:'說明'}]
}
function pairs(type, row, base) {
  const values = []
  function add(labels, source, before, prefix='', path='') {
    for (const [key, label] of Object.entries(labels)) {
      const zh = key === 'address' ? key : key+'_zh'
      const en = key+'_en'
      values.push({key:path+en, label:prefix+label, english:source[en],
        chinese:source[zh], previous:before?.[zh]})
    }
  }
  add(fields[type][1], row, base)
  if (type === 'homepages') for (const [key,[name,labels]] of Object.entries(repeaters)) {
    row[key]?.forEach((entry,i) => add(key==='regions' && entry.region==='北部' ? {city:labels.city,name:labels.name} : labels, entry, base?.[key]?.[i], name+(i+1)+' ', key+'.'+i+'.'))
  }
  return values
}

// Compare visible prose, ignoring editor-generated block IDs and formatting.
function text(value) {
  if (Array.isArray(value)) return value.map(text).join('')
  if (value && typeof value === 'object') return text(value.children ?? value.text)
  return typeof value === 'string' ? value.replace(/\r\n?/g,'\n') : ''
}
function visible(type, row) {
  return allowsEnglish(type, row) && (type !== 'privacy' || hasText(row.privacy_title_zh) && hasText(row.privacy_body_zh))
}

export function translationStatus(collection, row, live) {
  const types = collection === 'site_pages' ? ['site_pages','privacy'] : [collection]
  return types.map(type => {
    const name = fields[type][0]
    const all = pairs(type, row, live)
    const required = requirements(type, row)
    const missing = missingEnglish(type, row)
    const needed = all.filter(f => missing.includes(f.key))
    const optional = all.filter(f => !required.includes(f.key) && hasText(f.chinese) && !hasText(f.english))
    const changed = live ? all.filter(f => text(f.chinese).trim() !== text(f.previous).trim()) : []
    const enabled = englishEnabled(type, row)
    const losing = !!live && visible(type,live) && !visible(type,row)
    const state = !enabled ? '未啟用英文' : !all.some(f=>hasText(f.english)) ? '尚未翻譯'
      : needed.length ? '翻譯未完成' : changed.length ? '待重新確認' : '翻譯已完成'
    const reason = !enabled ? '已關閉英文版' : needed.length ? '缺少英文'+needed.map(f=>f.label).join('、')
      : '缺少中文隱私頁標題或本文'
    const notice = losing ? '發布後，已上線的英文'+name+'將不再顯示（'+reason+'）。' : ''
    const review = changed.length ? '中文'+changed.map(f=>f.label).join('、')+'已修改，請確認英文是否需要更新。' : ''
    return {type,name,state,needed,optional,required:all.filter(f=>required.includes(f.key)),
      enabled,visible:visible(type,row),notice,review}
  })
}
