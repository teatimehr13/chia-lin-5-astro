// The server, gallery and request guard all use this same set of variants.
// Run node scripts/image4b-static.mjs after changing it to refresh the browser bundle.
export const roles = {
  banner:   { widths: [1024, 1440, 1920], sizes: '100vw', quality: 70 },
  portrait: { widths: [480, 768], sizes: '100vw', quality: 68 },
  // Dense foliage exceeds the transfer budget at the largest normal sizes.
  // Apply only to the park scene's CMS photographs, never to product images.
  park:     { widths: [1024, 1440, 1680], sizes: '100vw', quality: 74 },
  parkMobile: { widths: [480, 600], sizes: '100vw', quality: 71 },
  card:     { widths: [240, 320, 480], sizes: '(max-width: 430px) 30vw, (max-width: 760px) 36vw, (max-width: 960px) 36vw, 240px', quality: 85 },
  detail:   { widths: [480, 1000], sizes: '(max-width: 760px) 78vw, min(38vw, 500px)', quality: 87 },
  zoom:     { widths: [1000, 1600], sizes: 'min(96vw, 1248px)', quality: 87 },
  thumb:    { widths: [96, 192], sizes: '76px', quality: 85 },
  logo:     { widths: [320, 600], sizes: 'clamp(184px, 15.25vw, 266px)', quality: 90 },
  news:     { widths: [320, 600], sizes: '(max-width: 760px) 34vw, 240px', quality: 81 },
  story:    { widths: [600, 1200], sizes: 'min(90vw, 880px)', quality: 80 },
  content:  { widths: [480, 768, 1200], sizes: '(max-width: 760px) 50vw, 32vw', quality: 80 },
  scenery:  { widths: [768, 1200], sizes: '100vw', quality: 76 },
}
export type PhotoRole = keyof typeof roles
// EmDash media keys can identify both a resource and a file version.
export const mediaKey = /^\/_emdash\/api\/media\/file\/[\w-]+(?:\.[\w-]+)?\.(?:jpe?g|png|webp|avif|gif)$/i
export const staticPhotos: Record<string, PhotoRole> = {
  '/mix/shuangxi-river.jpg': 'scenery', '/mix/counter.jpg': 'content',
  '/mix/dispatch.jpg': 'content', '/mix/picking.webp': 'content',
  ...Object.fromEntries(['briefing','park','consult','family','partners'].flatMap(name => [
    ['/mix/' + name + '.webp', 'banner'], ['/mix/' + name + '-mobile.webp', 'portrait'],
  ])),
}

// EmDash 1.8 wraps Astro's /_image endpoint, reading relative media keys from
// storage, including on first use of a new upload. Never proxy an absolute URL.
export function variant(url: string, width: number, quality: number) {
  if (mediaKey.test(url)) return '/_image?' + new URLSearchParams({
    href: url, w: String(width), q: String(quality), f: 'webp', fit: 'scale-down'
  })
  if (Object.hasOwn(staticPhotos, url)) return '/optimized/' + url.slice(5) + '-' + width + '.webp'
  return url
}

export function photoAttrs(url: string, role: PhotoRole, eager = ['banner','portrait','park','parkMobile','logo','detail','zoom'].includes(role), originalWidth = 0) {
  const { widths, sizes, quality } = roles[role]
  // A small original may be returned at 349px even when requesting 1000px.
  // Use its real width, and avoid redundant URLs for identical scale-downs.
  const pixels = Number.isSafeInteger(originalWidth) && originalWidth > 0 ? originalWidth : 0
  const candidates = widths.filter((_, i) => !pixels || !i || widths[i - 1] < pixels)
  const single = candidates.length === 1
  const width = role === 'zoom' && pixels && pixels <= roles.detail.widths[0] ? roles.detail.widths[0] : candidates.at(-1)!
  const src = variant(url, width, quality)
  const loading = eager ? 'eager' as const : 'lazy' as const
  return {
    'data-original': url, loading, decoding: 'async' as const,
    ...(role === 'detail' || role === 'banner' || role === 'park' || (role === 'card' && eager) ? {fetchpriority: eager ? 'high' as const : 'low' as const} : {}),
    ...(url === '/mix/common/identity.png' ? {width: 311, height: 67} : {}),
    ...(pixels ? {'data-pixels':pixels} : {}),
    // An explicit 1x resets the previous slide's pixel density on live updates.
    ...(src === url ? {} : single ? {srcset: src + ' 1x'} : {
      sizes, srcset: candidates.map(w => variant(url, w, quality) + ' ' + Math.min(w,pixels || w) + 'w').join(', ')
    }), src
  }
}
