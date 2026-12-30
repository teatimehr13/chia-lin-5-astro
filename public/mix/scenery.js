'use strict'

// Keep the original credit for the B2 photograph. Both links are informational only.
;(() => {
  const note = $('#footer small')
  if (!note || !$('#area[data-scene="B2"] .network-scene')) return
  const credits = document.createElement('span')
  credits.className = 'network-credits'
  const photo = document.createElement('small')
  const source = '<a href="https://commons.wikimedia.org/wiki/File:20220926_Shuangxi_Riverside_Park.jpg" target="_blank" rel="noopener noreferrer">20220926 Shuangxi Riverside Park.jpg</a>'
  const licence = '<a href="https://creativecommons.org/licenses/by-sa/2.0/deed.en" target="_blank" rel="noopener noreferrer">CC BY-SA 2.0</a>'
  photo.innerHTML = ui(
    '服務據點背景攝影　' + source + ' ／ 迷惘的人生 ／ ' + licence + '，依螢幕取景並淡化上緣。',
    'Locations photograph　' + source + ' by <span lang="zh-Hant">迷惘的人生</span>, ' + licence + ', cropped with a soft fade along the top.'
  )
  note.replaceWith(credits)
  credits.append(note, photo)
})()
