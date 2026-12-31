import {listingSeo} from '../catalog/seo.ts'
import type {Product} from '../catalog/model.ts'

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
// Original imports copied these two fields. Match only those defaults,
// independently for each language. All other overrides remain authoritative.
export function importedSeo(slug:string, title:string, ingredient:string, en:boolean) {
  if (!/^product-\d+$/.test(slug)) return {title:'',description:''}
  return {title, description:ingredient && (en?'Active ingredients: ':'主成分：') + ingredient}
}

export function productMeta(item:Product, en:boolean, otherVariants:string[]) {
  const copied=importedSeo(item.slug,item.title,item.ingredient,en)
  const ingredient=item.ingredient && (en?'Active ingredients: ':'主成分：')+item.ingredient
  const indication=item.indication && (en?'Indications: ':'適應症：')+item.indication
  return listingSeo({
    name:item.title, variant:item.specification,
    identifier:item.code && (en?'Item no. ':'品號 ')+item.code,
    summary:item.description, details:[indication,ingredient],
    titleOverride:item.titleOverride===copied.title?'':item.titleOverride,
    descriptionOverride:item.descriptionOverride===copied.description?'':item.descriptionOverride
  },otherVariants,en?'; ':'；')
}
