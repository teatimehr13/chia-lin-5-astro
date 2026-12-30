import type { APIRoute } from 'astro'
import {language, type Lang} from '../catalog/model'
import {getCatalogue} from './catalogue'
import {loadContent} from './content'
import {routes} from './resolve'

const headers={'Cache-Control':'private, no-store'}
export const index:APIRoute=async({url})=>{
  const {items}=await getCatalogue(language(url))
  return Response.json(items.map(({code,title,categories,url,fields,slug})=>({
    slug,code,title,nhi:fields.nhi_code,url,categories:categories.map(({slug,title})=>({slug,title}))
  })),{headers})
}
async function addresses(lang:Lang){
  const [catalog,content]=await Promise.all([getCatalogue(lang),loadContent(lang)])
  const r=routes(lang)
  return [content.home.heading&&r.home,r.catalog,r.news,content.contactTitle&&r.inquiry,
    content.privacy.title&&r.privacy,...catalog.items.map(i=>i.url),...catalog.tree.map(c=>c.url),
    ...content.news.map(n=>n.url),...content.topics.map(t=>r.news+'category/'+encodeURIComponent(t.key)+'/')].filter(Boolean)
}
export const sitemap:APIRoute=async({url,site})=>{
  const links=new Set([...(await addresses('zh')),...(await addresses('en'))])
  const records=[...links].map(path=>'<url><loc>'+new URL(path,site??url.origin).href.replaceAll('&','&amp;')+'</loc></url>')
  const xml='<?xml version="1.0" encoding="utf-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+records.join('\n')+'\n</urlset>'
  return new Response(xml,{headers:{...headers,'Content-Type':'application/xml; charset=utf-8'}})
}
