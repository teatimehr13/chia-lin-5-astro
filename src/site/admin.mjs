// Only map native editor fields to tabs. Unknown fields disable the grouping.
const pair = key => [key + '_zh', key + '_en']

export const siteSections = {
  site_settings: [
    ['basic','基本設定',[...pair('title'),'logo','favicon','share_image',...pair('intro')]],
    ['contact','聯絡資訊',['phone','email','address','address_en','fax','navigation']],
    ['footer','頁尾設定',['footer_menu',...pair('footer'),'copyright','social']]
  ],
  product_categories: [['basic','藥品分類',['title_zh','title_en','rank','parent']]],
  news_categories: [['basic','消息分類',['title_zh','title_en','rank']]],
  homepages: [
    ['basic', '主視覺', ['title_zh', ...pair('heading'), ...pair('summary')]],
    ['slides', '輪播圖片', ['slides']],
    ['about', '關於嘉林', [...pair('about_1'), ...pair('about_2'), 'about_image_left', 'about_image_right', ...pair('about_button_text')]],
    ['services', '服務項目', ['services']],
    ['featured', '精選品項', ['featured']],
    ['regions', '服務據點', ['regions']]
  ],
  site_pages: [
    ['basic', '聯絡頁', pair('title')],
    ['zh', '中文隱私權政策', ['privacy_title_zh', 'privacy_body_zh']],
    ['en', '英文隱私權政策', ['privacy_title_en', 'privacy_body_en']]
  ],
  news: [
    ['basic', '標題與分類', [...pair('title'), 'article_date', 'english_enabled', 'topic_key', 'cover_image', 'topics']],
    ['zh', '中文內容', ['summary_zh', 'body_zh']],
    ['en', '英文內容', ['summary_en', 'body_en']],
    ['links', '原站網址', [...pair('original_id'), ...pair('original_slug')]]
  ]
}
