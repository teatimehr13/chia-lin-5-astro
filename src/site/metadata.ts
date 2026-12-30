import type {Item} from './catalogue'

// 53570 theme, inc/seo.php. These labels and fallback sentences are source
// text. Do not infer or translate any medical field when a value is absent.
export const intro = (en:boolean) => en
  ? 'A specialist distributor of products from Taiwanese pharmaceutical and biotech companies, serving hospitals, clinics and pharmacies, and developing its own generic medicines.'
  : '結合台灣藥廠與生技公司產品的專業代理商，服務醫院、診所與藥局，持續開發自有學名藥。'
export function excerpt(text:string,en:boolean) {
  const chars=Array.from(text.replace(/\s+/gu,' ').trim())
  if(!chars.length)return intro(en)
  return chars.slice(0,110).join('').trimEnd()+(chars.length>110?'…':'')
}
export function productMeta(item:Item,en:boolean){
  const ingredient=item.ingredient&&(en?'Active ingredients: ':'主成分：')+item.ingredient
  // Phase 2A seeded a copy of the ingredient as the SEO description.
  // Keep explicit CMS overrides verbatim and derive the legacy default only
  // for originally imported records carrying that exact seed value.
  if(item.seoDescription && (item.seoDescription!==ingredient || !item.slug.startsWith('product-')))
    return item.seoDescription
  const indication=item.indication&&(en?'Indications: ':'適應症：')+item.indication
  return excerpt([indication,ingredient].filter(Boolean).join(en?'; ':'；'),en)
}
