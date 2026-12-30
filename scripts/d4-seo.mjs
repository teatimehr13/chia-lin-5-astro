// Anonymous, loopback-only canonical and hreflang crawl of a production preview.
import {serve,out} from './d4-perf-build.mjs'
import {parse} from 'parse5'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {writeFileSync} from 'node:fs'
import paths from '../fixtures/paths.json' with {type:'json'}

const result={start:new Date(),pages:[],errors:[],complete:false}
const check=(ok,path,key)=>{if(!ok)result.errors.push({path,key})}
const server=await serve('current')
const {origin}=server
const get=async path=>{
  const url=new URL(path,origin)
  assert.equal(url.origin,origin)
  return fetch(url,{redirect:'error',signal:AbortSignal.timeout(30000)})
}
const norm=url=>new URL(url,origin).href
const lang=path=>path.startsWith('/en/')?'en':'zh-TW'
const pair=path=>lang(path)==='en'?'zh-TW':'en'
async function visit(path,status=200,canonical=path){
  const r=await get(path),html=await r.text()
  const nodes=parse(html.slice(0,html.indexOf('</head>')+7)).childNodes.find(n=>n.tagName==='html').childNodes.find(n=>n.tagName==='head').childNodes
  const parts=nodes.filter(n=>n.attrs).map(n=>Object.fromEntries(n.attrs.map(a=>[a.name,a.value])))
  const links=parts.filter(a=>a.rel==='canonical')
  const alternate=Object.fromEntries(parts.filter(a=>a.hreflang).map(a=>[a.hreflang,a.href]))
  const title=nodes.find(n=>n.tagName==='title')?.childNodes[0]?.value
  const row={path,status:r.status,canonical:links[0]?.href,alternate,title,
    stories:[...html.matchAll(/class="nr-story" data-item="([^"]+)"/g)].map(m=>m[1]),
    products:[...html.matchAll(/<article data-code="([^"]+)"/g)].map(m=>m[1])}
  result.pages.push(row)
  check(r.status===status,path,'status')
  check(!!title&&parts.some(a=>a.name==='description'&&a.content?.trim()),path,'title/description')
  check(parts.some(a=>a.name==='robots'&&a.content.includes('noindex')),path,'noindex')
  check(r.headers.get('cache-control')?.includes('no-store'),path,'no-store')
  if(status===200){
    check(links.length===1&&row.canonical===norm(canonical),path,'canonical')
    check(parts.some(a=>a.property==='og:url'&&a.content===row.canonical),path,'og:url')
    check(alternate[lang(path)]===row.canonical,path,'hreflang self')
    check(alternate['x-default']===(alternate['zh-TW']??row.canonical),path,'x-default')
  }else check(!links.length&&!Object.keys(alternate).length&&!parts.some(a=>a.property==='og:url'),path,'missing metadata')
  return row
}
try{
  result.build=server.data
  const sitemap=await get('/sitemap.xml')
  assert.equal(sitemap.status,200)
  const locs=[...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1].replaceAll('&amp;','&'))
  const sitemapSet=new Set(locs)
  assert.equal(sitemapSet.size,locs.length)
  // The imported WP reference uses lowercase escapes. The URL constructor
  // uses uppercase escapes for Unicode slugs. Also GET any spelling variant.
  const escapeCase=href=>href.replace(/%[\da-f]{2}/gi,code=>code.toUpperCase())
  const byEscape=new Map(locs.map(href=>[escapeCase(href),href]))
  assert.equal(byEscape.size,locs.length)
  assert.ok(locs.length>450)
  for(const ref of [...paths.products,...paths.categories,...paths.stories])for(const language of ['zh','en']){
    const path=ref[language],href=byEscape.get(escapeCase(norm(path)))
    check(!!href,path,'legacy URL absent from sitemap')
    if(href&&href!==norm(path))await visit(path,200,href)
  }
  result.sitemap=locs.length
  const queue=locs.slice()
  async function worker(){
    while(queue.length){
      const next=new URL(queue.shift())
      assert.equal(next.origin,origin)
      await visit(next.pathname+next.search)
    }
  }
  await Promise.all([worker(),worker()])
  const pages=new Map(result.pages.filter(row=>sitemapSet.has(norm(row.path))).map(row=>[norm(row.path),row]))
  for(const [url,row] of pages){
    const peer=row.alternate[pair(row.path)]
    if(peer)check(pages.get(peer)?.alternate[lang(row.path)]===url,row.path,'alternate reciprocal')
  }
  const groups=[
    {news:'/news/',old:'/category/uncategorized/',catalog:'/products/',language:'zh'},
    {news:'/en/latest-news/',old:'/en/category/uncategorized-en/',catalog:'/en/products/',language:'en'}]
  for(const {news,old,catalog,language} of groups){
    const first=pages.get(norm(news))
    const page2=news+'?news_page=2'
    const second=await visit(page2)
    assert.equal(first.stories.length,5)
    assert.equal(second.stories.length,1)
    assert.equal(new Set([...first.stories,...second.stories]).size,6)
    const other=groups.find(g=>g.news!==news)
    for(const path of [news+'page/2/',news+'page/2/?news_page=1',news+'page/2/?news_page=99',old+'page/2/?news_page=1',old+'?news_page=2',news+'?news_page=2&news_page=1']){
      const row=await visit(path,200,page2)
      check(row.alternate[pair(path)]===norm(other.news+'?news_page=2'),path,'alternate page 2')
      check(row.stories.join()===second.stories.join()&&row.title===second.title,path,'page 2 content')
    }
    const one=await visit(news+'page/1/?news_page=2',200,news)
    check(one.stories.join()===first.stories.join(),one.path,'page 1 content')
    for(const suffix of ['?news_page=-1','?news_page=2.5','page/3/?news_page=1','category/nonexistent/'])await visit(news+suffix,404)
    for(const size of [12,24,48]){
      const total=language==='zh'?176:175
      for(let n=1;n<=Math.ceil(total/size);n++){
        const canonical=catalog+(n===1?'':'?catalog_page='+n+(size===12?'':'&size='+size))
        const row=await visit(n===1?catalog+'?size='+size:canonical,200,canonical)
        check(row.products.length===Math.min(total-(n-1)*size,size),row.path,'count')
      }
    }
    const ordered=catalog+'?catalog_page=2&size=24&catalog_order=name'
    const a=await visit(ordered)
    const b=await visit(catalog+'page/2/?sort=name',200,ordered)
    check(a.products.join()===b.products.join(),ordered,'catalog path page')
    const query=catalog+'?q=AC42570100'
    await visit((language==='zh'?'/':'/en/')+'?s=AC42570100',200,query)
    await visit(catalog+'?catalog_page=999',404)
  }
  console.log('Sitemap',locs.length,'total',result.pages.length,'errors',result.errors.length,result.errors.slice(0,6))
  assert.equal(result.errors.length,0)
  result.complete=true
}finally{
  result.finish=new Date()
  writeFileSync(resolve(out,'seo.json'),JSON.stringify(result,null,2))
  await server.close()
}
