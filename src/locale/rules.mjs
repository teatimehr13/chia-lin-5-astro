// Same decisions for public SSR, anonymous data and the admin advisory.
export function hasText(value) {
  if (Array.isArray(value)) return value.some(hasText)
  if (typeof value === 'object' && value) return hasText(value.children ?? value.text)
  return typeof value === 'string' && Boolean(value.trim())
}
export function requirements(type, row) {
  const both = fields => fields.filter(k=>hasText(row[k+'_zh'])).map(k=>k+'_en')
  switch(type){
    case 'products': return ['title_en',...both(['ingredient','specification','indication','dosage'])]
    case 'news': return ['title_en',...both(['body'])]
    case 'privacy': return ['privacy_title_en','privacy_body_en']
    case 'homepages': return ['heading_en',...both(['summary'])]
    case 'site_settings': return hasText(row.address ?? row.address_zh) ? ['address_en'] : []
    default: return ['title_en']
  }
}
export function missingEnglish(type,row){
  return requirements(type,row).filter(key=>!hasText(row[key]))
}
export function englishEnabled(type,row){
  return !['products','news'].includes(type)||row.english_enabled===true||row.english_enabled===1
}
export function allowsEnglish(type,row){
  return englishEnabled(type,row)&&!missingEnglish(type,row).length
}
