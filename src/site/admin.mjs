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
    ['privacy', '隱私權政策', [...pair('privacy_title'), ...pair('privacy_body')]]
  ],
  news: [
    ['basic', '基本資料', [...pair('title'), 'article_date', 'topic_key', 'cover_image']],
    ['article', '文章內容', [...pair('summary'), ...pair('body')]],
    [null, '', ['english_enabled','topics',...pair('original_id'), ...pair('original_slug')]]
  ]
}
