'use strict'

// About A is rendered by Astro. Retain the original fallback if a CMS image is unavailable.
;(() => {
  for (const img of document.querySelectorAll('#about .company-photos img[data-file]')) {
    const file = img.dataset.file
    const original = ChiaWP.home.media?.[file]
    const fallback = ChiaWP.base + file
    const queue = [...new Set([original?.url, fallback].filter(url => url && url !== img.dataset.original))]
    function restore() {
      if (!queue.length) return
      const url = queue.shift()
      ChiaPhotos.set(img, url, 'content')
    }
    img.addEventListener('error', restore)
    if (img.complete && !img.naturalWidth) restore()
  }
})()
