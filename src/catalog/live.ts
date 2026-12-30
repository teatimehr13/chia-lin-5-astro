import { directory, groupId, publishedLinks } from './references'
import { navigation, type Navigation } from './pagination'
import type { AstroGlobal } from 'astro'
import { decodeSlug, getEmDashCollection, getEmDashEntry, getRequestContext } from 'emdash'
import { read } from './public-read.ts'
import {
  categories, category, categoryPath, language, localPath, matches, product, productPath,
  record, str, summary, validSlug, visible, type Category, type Lang, type Product, type Row, type Summary,
} from './model'

export { read }

export async function published(type: 'products' | 'product_categories') {
  const result = await getEmDashCollection(type, { status: 'published', orderBy: { rank: 'asc', slug: 'asc' } })
  if (result.error) throw result.error
  return result.entries.map(entry => record(entry.data))
}

// Reference fields live outside collection rows. Resolve only the displayed products,
// with one batched selection per product, never one request per category.
interface Source { baseline?: boolean }
async function summaries(rows: Row[], lang: Lang, source: Source) {
  if (!source.baseline) {
    const links = await publishedLinks(rows,lang)
    return rows.map(row => summary(row,lang,links.get(groupId(row)) ?? []))
  }
  // Baseline for the isolated localhost probe. Resolve each card as in 1B.
  const items = await Promise.all(rows.map(async row => {
    const { entry, error, isPreview } = await getEmDashEntry('products', str(row.slug), {
      references: { categories: true },
    })
    if (error) throw error
    const data = record(entry?.data)
    if (!entry || isPreview || data.id !== row.id || data.slug !== row.slug || !visible(data, lang)) return
    return summary(data, lang, categories(entry.references?.categories?.entries, lang))
  }))
  return items.filter((item): item is Summary => !!item)
}

async function selected(lang: Lang, query = '', legacy = false) {
  const rows = legacy ? await published('products') : await directory()
  return rows.filter(row => visible(row,lang) && matches(row,lang,query))
}

async function cards(rows:Row[], lang:Lang, links?:Map<string,Category[]>) {
  if(!rows.length) return []
  const result=await getEmDashCollection('products',{status:'published',limit:rows.length,
    where:{slug:rows.map(row=>str(row.slug))}})
  if(result.error) throw result.error
  const fresh=new Map(result.entries.map(e=>{const data=record(e.data);return [data.id,data]}))
  const refs=links ?? await publishedLinks(rows,lang)
  return rows.flatMap(row=>{
    const current=fresh.get(row.id)
    if(!current || current.slug!==row.slug || !visible(current,lang))return []
    return [summary(current,lang,refs.get(groupId(row)) ?? [])]
  })
}

async function listing(lang: Lang, source:Source, url:URL, path:string, query?:string, group?:Category) {
  const rows = await selected(lang,query,source.baseline)
  const links = group ? await publishedLinks(rows,lang) : undefined
  const filtered = group ? rows.filter(row=>links?.get(groupId(row))?.some(link=>link.slug===group.slug)) : rows
  const nav = navigation(url,path,filtered.length,lang,query)
  if (!nav) return
  const {start,size,page}=nav
  const part=filtered.slice(start,start+size)
  const items = source.baseline ? await summaries(part,lang,source) : await cards(part,lang,links)
  return {nav,items,query,path:query !== undefined ? path : nav.href(page,size,'zh'),hasEnglish:true}
}

export function searchIndex(lang: Lang) {
  return read(async () => (await summaries(await selected(lang),lang,{})).map(({ slug, title, code, nhi, categories }) => ({
    slug, code, title, nhi, categories, url: localPath(lang, productPath(slug)),
  })))
}

export function sitemapPaths() {
  return read(async () => {
    const [products, groups] = await Promise.all([directory(), published('product_categories')])
    return (['zh', 'en'] as const).flatMap(lang => [
      '/', '/products/',
      ...products.filter(row => visible(row, lang)).map(row => productPath(str(row.slug))),
      ...groups.filter(row => category(row, lang)).map(row => categoryPath(str(row.slug))),
    ].map(path => localPath(lang, path)))
  })
}

export interface Page {
  nav?: Navigation
  path?: string
  hasEnglish?: boolean
  preview?: boolean
  item?: Product
  items?: Summary[]
  group?: Category
  parent?: Category
  query?: string
}

async function detail(lang: Lang, slug: string, source:Source): Promise<Page | undefined> {
  const { entry, error, isPreview } = await getEmDashEntry('products', slug, {
    references: { categories: true, related: true },
  })
  if (error) throw error
  const data = record(entry?.data)
  if (!entry || data.slug !== slug || !visible(data, lang, isPreview)) return
  if (isPreview && getRequestContext()?.preview?.id !== data.id) return
  const links = categories(entry.references?.categories?.entries, lang)
  const related = (entry.references?.related?.entries ?? []).map(row => record(row.data))
    .filter(row => row.slug !== slug && visible(row, lang))
  const items = await read(() => summaries(related, lang, source))
  return {
    item: product(data, lang, links, items), path: productPath(slug),
    hasEnglish: visible(data, 'en'), preview: isPreview,
  }
}

async function categoryPage(lang: Lang, slug: string, source:Source, url:URL): Promise<Page | undefined> {
  const { entry, error } = await getEmDashEntry('product_categories', slug, { references: { parent: true } })
  if (error) throw error
  const data = record(entry?.data)
  const group = category(data, lang)
  if (!entry || !group || group.slug !== slug) return
  const [parent] = categories(entry.references?.parent?.entries, lang)
  const list = await listing(lang,source,url,categoryPath(slug),undefined,group)
  if(!list) return
  return { ...list, group, parent, hasEnglish: !!category(data, 'en') }
}

type Route = 'products' | 'categories' | 'search'

async function resolve(lang: Lang, route: Route, url: URL, source:Source, param?: string): Promise<Page | undefined> {
  if (param) {
    const slug = decodeSlug(param) ?? ''
    if (!validSlug(slug)) return
    return route === 'products'
      ? read(() => detail(lang, slug, source), true)
      : read(() => categoryPage(lang, slug, source, url))
  }
  const query = route === 'search' ? (url.searchParams.get('q') ?? '').trim() : undefined
  return read(()=>listing(lang,source,url,'/'+route+'/',query))
}

export async function catalogPage({ url, params, response, request }: Pick<AstroGlobal, 'url' | 'params' | 'response' | 'request'>, route: Route) {
  const lang = language(url)
  response.headers.set('Cache-Control', 'private, no-store')
  try {
    const baseline = ['localhost','127.0.0.1'].includes(url.hostname)
      && request.headers.get('x-lab-probe')==='local' && request.headers.get('x-lab-reference')==='legacy'
    const page = await resolve(lang, route, url, {baseline}, params.slug)
    response.status = page ? 200 : 404
    return { lang, ...page, status: response.status }
  } catch (error) {
    if(import.meta.env.DEV) console.error('Catalogue unavailable',error instanceof Error ? error.message.slice(0,200) : '')
    response.headers.set('Retry-After','60')
    response.status = 503
    return { lang, status: response.status }
  }
}
