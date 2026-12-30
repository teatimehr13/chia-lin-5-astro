import { mediaKey, roles, variant } from './pictures.ts'

// One shared JPEG size for email and LINE Flex. Only published media pass mediaGuard.
export function notificationThumb(href:string) {
  if (!mediaKey.test(href) || href.length>512) return ''
  return '/_image?' + new URLSearchParams({href, w:'96', q:'85', f:'jpeg', fit:'scale-down'})
}

// Enforce exact origin-relative storage keys and canonical query strings.
// This site uses no remote image sources or arbitrary runtime transformations.
export function photoGuard(url: URL): Response | undefined {
  if (!/^\/_image\/?$/.test(url.pathname)) return
  const href = url.searchParams.get('href') ?? ''
  if (notificationThumb(href) === url.pathname + url.search) return
  const width = Number(url.searchParams.get('w'))
  if (mediaKey.test(href) && Object.values(roles).some(({widths, quality}) =>
    widths.includes(width) && variant(href, width, quality) === url.pathname + url.search)) return
  // EmDash's picker uses an absolute same-origin file with an optional content hash.
  // Accept only the native serializer, not arbitrary origins, filters or nested URLs.
  if (href.startsWith(url.origin + '/') && [80, 240, 400, 1200].includes(width)) {
    const key = href.slice(url.origin.length).replace(/\?_emdash_media=sha1%3A[0-9a-f]{40}$/, '')
    const query = new URLSearchParams({href, w: String(width), f: 'webp'})
    if (mediaKey.test(key) && url.pathname === '/_image' && url.search === '?' + query) return
  }
  return new Response(null, { status: 400, headers: { 'Cache-Control': 'no-store' } })
}
