import {allowsEnglish} from '../locale/rules.mjs'
import {compareRank} from '../sorting/rank.ts'
export type Lang = 'zh' | 'en'
export type Row = Record<string, unknown>
export type Category = { slug: string; title: string }

export const language = (url: URL): Lang => url.pathname.startsWith('/en/') ? 'en' : 'zh'
export const locale = (lang: Lang) => lang === 'zh' ? 'zh-TW' : 'en'
export const other = (lang: Lang): Lang => lang === 'zh' ? 'en' : 'zh'
export const localPath = (lang: Lang, path: string) => (lang === 'en' ? '/en' : '') + path
export const productPath = (slug: string) => '/products/' + encodeURIComponent(slug) + '/'
export const categoryPath = (slug: string) => '/categories/' + encodeURIComponent(slug) + '/'
export const absolute = (site: URL | undefined, path: string) => new URL(path, site ?? 'http://localhost:4601').href
export const validSlug = (slug: string) => /^[\p{L}\p{M}\p{N}_-]+$/u.test(slug)
export const str = (value: unknown) => typeof value === 'string' ? value.trim() : ''
export const record = (value: unknown): Row => value && typeof value === 'object' ? value as Row : {}
const rows = (value: unknown) => Array.isArray(value) ? value.map(record) : []
const field = (row: Row, key: string, lang: Lang) => str(row[key + '_' + lang])

export function visible(row: Row, lang: Lang, preview = false) {
  return (preview || row.status === 'published') && validSlug(str(row.slug)) &&
    !!str(row.title_zh) && (lang === 'zh' || (row.english_enabled===true && allowsEnglish('products',row)))
}

export function category(row: Row, lang: Lang): Category | undefined {
  const slug = str(row.slug)
  const title = field(row, 'title', lang)
  if (row.status !== 'published' || !validSlug(slug) || !str(row.title_zh) || !title) return
  return { slug, title }
}

export function categories(entries: { data: unknown }[] | undefined, lang: Lang) {
  return (entries ?? []).map(entry => record(entry.data))
    .sort(compareRank)
    .map(row => category(row, lang)).filter((item): item is Category => !!item)
}

// Keep media local to this installation. Never copy filenames or IDs from the previous lab.
export function media(value: unknown) {
  const item = record(value)
  const key = str(record(item.meta).storageKey) || str(item.storageKey)
  if (/^[\w-]+(?:\.[\w-]+)?\.(?:png|jpe?g|webp|gif|avif)$/i.test(key)) return '/_emdash/api/media/file/' + key
  const src = (str(item.url) || str(item.src) || str(value)).replace(/^http:\/\/(?:localhost|127\.0\.0\.1):\d+/, '')
  return /^\/_emdash\/api\/media\/file\/[\w-]+(?:\.[\w-]+)?\.(?:png|jpe?g|webp|gif|avif)$/i.test(src) ? src : ''
}

export function matches(row: Row, lang: Lang, query: string) {
  const normalized = (value: string) => value.normalize('NFKC').toLowerCase()
  const needle = normalized(query.trim())
  return [field(row, 'title', lang), str(row.code), str(row.nhi)]
    .some(value => normalized(value).includes(needle))
}

export function summary(row: Row, lang: Lang, links: Category[]) {
  const title = field(row, 'title', lang)
  return {
    slug: str(row.slug), code: str(row.code), nhi: str(row.nhi), title, categories: links,
    specification: field(row, 'specification', lang), photo: media(row.photo),
    alt: field(row, 'alt', lang) || title,
  }
}

export type Summary = ReturnType<typeof summary>

export function product(row: Row, lang: Lang, links: Category[], related: Summary[]) {
  const item = summary(row, lang, links)
  const description = field(row, 'description', lang)
  const titleOverride = field(row, 'seo_title', lang)
  const descriptionOverride = field(row, 'seo_description', lang)
  const packs = rows(row.packs).filter(p => typeof p.amount === 'number' && str(p.unit))
    .map(p => [String(p.amount), str(p.unit), str(p.capacity)].filter(Boolean).join(' '))
  const sources=[row.photo,...rows(row.gallery).map(g=>g.photo)]
  const images=[...new Set(sources.map(media).filter(Boolean))]
  const galleryWidths=images.map(url=>Number(record(sources.find(v=>media(v)===url)).width)||0)
  return {
    ...item, related, description, packs, images, galleryWidths,
    ingredient: field(row, 'ingredient', lang), indication: field(row, 'indication', lang),
    dosage: field(row, 'dosage', lang), notes: field(row, 'notes', lang),
    titleOverride, descriptionOverride,
    seoTitle: titleOverride || item.title,
    seoDescription: descriptionOverride || description,
  }
}

export type Product = ReturnType<typeof product>
