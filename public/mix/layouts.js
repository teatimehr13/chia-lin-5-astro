// 序號依首頁順序，八位數可還原一組選稿，也可直接傳給獨立預覽。
window.ChiaLayouts = {
  initial: '11213212',
  briefingAbout: 'A',
  briefingServices: 'I1',
  serviceTone: '2',
  briefingProducts: 'E3-3',
  briefingArea: '3A2',
  briefingMap: 'veil',
  areaDesktopTrigger: 20,
  briefingNews: 'D',
  briefingContact: 'I',
  briefingFooter: 'A3',
  briefingRhythm: 'I',
  // The three integrated homepage layouts use the same content and motion controls.
  integratedRhythms: ['I','J','K'],
  briefingFacts: 'FI',
  // I 版依序設定 Hero 主標、各區標題、內容。
  briefingMotion: 'CB5',
  motionCode(value) {
    if (typeof value !== 'string') return ''
    if (/^[0A-F]{2}[0-5]$/.test(value)) return value
    // Older previews used the same title effect for the Hero and all six sections.
    return /^[0A-F][0-5]$/.test(value) ? value[0] + value : ''
  },
  valid: code => /^[123]{8}$/.test(code),
  sections: [
    ['mast','導覽列'],
    ['hero','主視覺'],
    ['about','關於嘉林'],
    ['service','服務項目'],
    ['products','產品介紹'],
    ['area','服務據點'],
    ['news','最新消息'],
    ['contact','聯絡我們']
  ]
}
