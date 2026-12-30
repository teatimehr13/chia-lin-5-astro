import type { Lang } from './model'

export function labels(lang: Lang) {
  const en = lang === 'en'
  return {
    brand: en ? 'Chia Lin' : '嘉林藥品',
    list: en ? 'Product catalogue' : '商品型錄',
    open: en ? 'Browse products' : '瀏覽全部商品',
    other: en ? '繁體中文' : 'English',
    notice: en
      ? 'Local test only. Product information has not undergone medical review.'
      : '僅供本機測試。中英文資料均未經藥品專業審查。',
    preview: en ? 'Editor preview' : '編輯預覽',
    search: en ? 'Search' : '搜尋',
    hint: en ? 'Product name, product code or NHI code' : '輸入品名、品號或健保碼',
    results: en ? 'Search results' : '搜尋結果',
    empty: en ? 'No matching products.' : '查無符合條件的商品。',
    category: en ? 'Product category' : '商品分類',
    code: en ? 'Product code' : '品號',
    nhi: en ? 'NHI code' : '健保碼',
    packs: en ? 'Packaging' : '包裝',
    specification: en ? 'Specification' : '規格',
    ingredient: en ? 'Ingredients' : '成分',
    indication: en ? 'Indications' : '適應症',
    dosage: en ? 'Dosage' : '用法用量',
    notes: en ? 'Notes' : '備註',
    related: en ? 'Related products' : '相關商品',
    missing: en ? 'Page unavailable' : '找不到此頁面',
    unavailable: en ? 'Catalogue temporarily unavailable' : '暫時無法讀取型錄',
  }
}
