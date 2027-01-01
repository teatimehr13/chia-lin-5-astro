import { getEmDashCollection, getMenu, type MenuItem } from 'emdash'
import { read } from '../catalog/public-read.ts'
import { record, str, validSlug, visible } from '../catalog/model'
import { cleanPath, itemForPath, productUrl } from '../site/catalogue'
import { newsItems, topicDirectory } from '../site/content'
import type { SitePage } from '../site/resolve'

export interface Link {
  label: string
  href: string
  title?: string
  target?: '_blank'
  active?: 'page'
  mega: boolean
  children: Link[]
}

// EmDash resolves references to /collection/slug/. The public site has one
// content locale, two sets of fields and pre-existing per-language permalinks.
async function destinations(items: MenuItem[], s: SitePage) {
  const { urls:u, lang, front, catalog } = s
  const home = u.home === u.catalog ? '' : u.home
  const sections: Record<string,string> = {
    '#products':u.catalog,
    '#contact':u.inquiry,
    '#news':u.news
  }
  for (const id of ['#about','#service','#area','#top']) sections[id] = home && (front?'':home) + id
  const fixed = new Map<string,string>([
    ['/',home], ['/homepages/home/',home], ['/products/',u.catalog],
    ['/site_pages/pages/',u.inquiry], ['/contact/',u.inquiry], ['/contact-us/',u.inquiry],
    ['/privacy-policy/',u.privacy], ['/privacy/',u.privacy],
    ['/news/',u.news], ['/latest-news/',u.news], ['/site_settings/global/','']
  ])
  const mapped = new Map<string,string>()
  const products = new Set<string>(), articles = new Set<string>(), topics = new Set<string>()
  const resolve = (url:string) => {
    if (Object.hasOwn(sections,url)) return sections[url]
    if (!url.startsWith('/')) return url // Native getMenu already validates link schemes.
    const { pathname, search, hash } = new URL(url,'https://local.invalid')
    const path = cleanPath(pathname).replace(/^\/en\//,'/')
    const extra = search + hash
    const link = (v?:string) => v ? v + extra : ''
    if (fixed.has(path)) return link(fixed.get(path))
    const [,kind,slug] = path.match(/^\/([^/]+)\/([^/]+)\/$/) || []
    if (kind === 'product_categories' || kind === 'categories') {
      return link(catalog.tree.find(c=>c.slug===slug)?.url)
    }
    if (kind === 'products' || kind === 'drug') {
      const category = catalog.tree.find(c=>[c.url,c.alternate].some(v=>v && cleanPath(v).replace(/^\/en\//,'/')===path))
      if (category) return link(category.url)
      const key = itemForPath(cleanPath(pathname),pathname.startsWith('/en/')?'en':'zh')
      if (!key || !validSlug(key)) return ''
      products.add(key)
      return link(mapped.get('products/'+key))
    }
    if (kind === 'news' || kind === 'news_categories') {
      if (!validSlug(slug)) return ''
      ;(kind === 'news' ? articles : topics).add(slug)
      return link(mapped.get(kind+'/'+slug))
    }
    return url
  }
  function collect(rows:MenuItem[]) {
    for (const row of rows) {
      resolve(row.url)
      collect(row.children)
    }
  }
  collect(items)
  // No extra reads for the default menu. Load only editor-selected entries,
  // in batches, to apply the same publication / translation gates as the pages.
  await Promise.all(([['products',products],['news',articles],['news_categories',topics]] as const)
    .map(async ([collection,keys])=>{
      const slugs = [...keys]
      for(let start=0; start<slugs.length; start+=50) {
        const slug = slugs.slice(start,start+50)
        const result = await getEmDashCollection(collection,{status:'published',where:{slug},limit:slug.length})
        if (result.error) throw result.error
        for (const entry of result.entries) {
          const row = record(entry.data), id = str(row.slug)
          const target = collection==='products' ? visible(row,lang) && productUrl(id,lang) :
            collection==='news' ? newsItems([row],lang)[0]?.url :
            topicDirectory([row],lang).length && u.news+'category/'+encodeURIComponent(id)+'/'
          if (target) mapped.set(collection+'/'+id,target)
        }
      }
    }))
  return resolve
}

export function headerLinks(s:SitePage, slot:'header'|'footer'='header') {
  return read(async () => {
    const menu = await getMenu(slot+'-'+s.lang,{locale:'zh-TW',trailingSlash:'always'})
    if (!menu && slot==='footer') return []
    // Never restore links removed by an editor from an existing (even empty) menu.
    const source = menu?.items ?? s.nav.map(({key,label})=>({id:key,label,url:'#'+key,children:[]}))
    const resolve = await destinations(source,s)
    let hasMega = false
    function links(rows:MenuItem[],root=false):Link[] {
      return rows.flatMap((item):Link[]=>{
        // The seed's #area was intentionally hidden. New explicit links use
        // /#area so visitors can reach the location from any page or locale.
        if(root && item.url==='#area' && !item.children.length)return []
        const href = resolve(item.url), label = item.label.trim()
        if (!label || !href) return []
        const mega = root && !hasMega && item.url==='#products'
        if (mega) hasMega = true
        const current = href===s.canonical || mega && ['product','catalog'].includes(s.page) ||
          href===s.urls.news && s.page==='story'
        return [{href,label,mega,title:item.titleAttr,target:item.target==='_blank'?'_blank':undefined,
          active:current?'page':undefined,children:links(item.children)}]
      })
    }
    return links(source,true)
  })
}
