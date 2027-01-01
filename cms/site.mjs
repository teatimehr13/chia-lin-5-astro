// Append these to the existing product collections before initialising an empty site.
// A revision always contains both languages. Reordering rows keeps translations paired.
const field = (slug, label, type = 'string', required = false) => ({ slug, label, type, required })
const choice = (slug, label, options) => ({ ...field(slug, label, 'select', true), options })
const rows = (slug, label, subFields, maxItems) => ({
  ...field(slug, label, 'repeater'), validation: { subFields, ...(maxItems ? { maxItems } : {}) }
})
const pair = (key, label, type, required = false) => [
  field(key + '_zh', '中文｜' + label, type, required), field(key + '_en', '英文｜' + label, type)
]
const group = (slug, label, sortOrder, fields, listColumns = []) => ({
  slug, label, labelSingular: label, sortOrder, titleField: 'title_zh',
  supports: ['drafts', 'revisions'], admin: { listColumns, ...(['site_settings', 'homepages', 'site_pages'].includes(slug) ? {quickCreate:false} : {}) }, fields
})
export const collections = [
  group('site_settings', '網站設定', 3, [
    field('title_zh', '站名', 'string', true),
    field('logo', '網站標誌（留空沿用核定圖）', 'image'),
    field('phone', '電話', 'string', true), field('fax', '傳真'),
    field('email', '公開信箱', 'string', true), field('address', '地址', 'string', true),
    field('address_en', '英文地址（留空沿用地址）'),
    rows('navigation', '主選單（拖曳調整順序）', [
      choice('section', '目標區塊', ['about', 'service', 'products', 'area', 'news', 'contact']),
      ...pair('label', '選單名稱', 'string', true)
    ], 6)
  ], ['phone', 'email']),
  group('homepages', '首頁', 4, [
    field('title_zh', '頁面名稱', 'string', true),
    ...pair('heading', '主標題', 'text', true), ...pair('summary', '主視覺說明', 'text'),
    rows('slides', '主視覺輪播（手機圖留空時沿用桌機圖）', [
      choice('scene', '畫面', ['briefing', 'family', 'consult', 'park', 'partners']),
      field('desktop', '桌機圖', 'image'), field('mobile', '手機圖', 'image'),
      ...pair('alt', '替代文字')
    ], 5),
    ...pair('about_1', '公司簡介第一段', 'text'), ...pair('about_2', '公司簡介第二段', 'text'),
    field('about_image_left', '公司簡介左圖', 'image'), field('about_image_right', '公司簡介右圖', 'image'),
    ...pair('about_button_text', '公司簡介按鈕'),
    rows('services', '服務項目', [
      choice('art', '插圖', ['stock', 'nutrition', 'sachets', 'lab']),
      ...pair('title', '名稱', 'string', true), ...pair('eyebrow', '副標題'), ...pair('summary', '說明', 'text')
    ], 4),
    rows('regions', '服務據點（總部地址取自網站設定）', [
      choice('region', '區域', ['北部', '中部', '南部']),
      ...pair('city', '地名'), ...pair('name', '據點名稱', 'string', true),
      ...pair('description', '說明', 'text'), ...pair('short', '手機短版說明')
    ], 3),
    { slug: 'featured', label: '精選品項', type: 'reference',
      validation: { targetCollection: 'products', multiple: true } }
  ]),
  group('site_pages', '聯絡與隱私', 5, [
    ...pair('title', '聯絡頁標題', 'string', true), ...pair('privacy_title', '隱私頁標題'),
    ...pair('privacy_body', '隱私權政策', 'portableText')
  ], ['title_en']),
  group('news', '最新消息', 6, [
    ...pair('title', '文章標題', 'string', true).map(f => ({ ...f, searchable: true })),
    field('article_date', '顯示日期', 'datetime', true),
    { ...field('english_enabled', '啟用英文版', 'boolean'), defaultValue: false },
    rows('topics', '消息分類', [
      field('key', '分類代碼', 'string', true), ...pair('label', '分類名稱')
    ]),
    ...pair('summary', '摘要（空白時取自內文）', 'text'),
    ...pair('body', '文章內文', 'portableText'),
    ...pair('original_id', '原站文章編號（新文章留空）', 'integer'),
    ...pair('original_slug', '原站網址末段（新文章留空）')
  ], ['article_date', 'english_enabled'])
]
