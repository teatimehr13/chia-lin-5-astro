// Read-only review of the actual local catalogue, including products added
// after import. Report exceptions by language and item code, never edit them.
import {parse} from 'parse5'
import assert from 'node:assert/strict'
import {origin} from './local.mjs'

async function read(path) {
  const url = new URL(path, origin)
  assert.equal(url.origin, origin)
  const res = await fetch(url, {redirect:'error',signal:AbortSignal.timeout(20000)})
  assert.ok(res.ok, path+' HTTP '+res.status)
  return res
}

function metadata(html, discover) {
  const result = {title:'',description:'',alt:'',canonical:'',shareTitle:'',shareDescription:''}
  function visit(node, mainImage = false) {
    const attrs = Object.fromEntries((node.attrs ?? []).map(a=>[a.name,a.value]))
    if (node.tagName==='a' && attrs.href) discover(attrs.href)
    if (node.tagName==='title' && node.parentNode.tagName==='head') result.title=node.childNodes[0]?.value?.trim()
    if (node.tagName==='meta') {
      if (attrs.name==='description') result.description=attrs.content?.trim()
      if (attrs.property==='og:title') result.shareTitle=attrs.content?.trim()
      if (attrs.property==='og:description') result.shareDescription=attrs.content?.trim()
    }
    if (node.tagName==='link' && attrs.rel==='canonical') result.canonical=attrs.href
    if (node.tagName==='img' && mainImage) result.alt=attrs.alt?.trim()
    for (const child of node.childNodes ?? []) visit(child,mainImage || attrs.class==='product-photo')
  }
  visit(parse(html))
  return result
}

for (const lang of ['zh','en']) {
  const index = await (await read((lang==='en'?'/en':'')+'/index.json')).json()
  assert(index.length, 'No published products in '+lang)
  const rows = []
  const full = process.argv.includes('--site')
  const home = lang==='en'?'/en/':'/'
  const work = index.map(item=>({...item,product:true}))
  const seen = new Set(index.map(item=>decodeURI(item.url)))
  function discover(href) {
    if (!full || !href.startsWith('/') || href.startsWith('//')) return
    const link = new URL(href,origin)
    if (link.origin!==origin || !link.pathname.endsWith('/') || link.pathname.startsWith('/_')) return
    if (link.pathname.startsWith('/en/')!==(lang==='en')) return
    if (link.search && !/^\?(?:catalog_page|news_page)=\d+$/.test(link.search)) return
    // The first page and the next-story links share a canonical with the bare URL.
    if (link.searchParams.has('news_page') && !/^\/(?:news|en\/latest-news)\//.test(link.pathname)) link.search=''
    if (link.search.endsWith('=1')) link.search=''
    const url=link.pathname+link.search, code=decodeURI(url)
    if (!seen.has(code)) {
      seen.add(code)
      work.push({url,code,product:false})
    }
  }
  discover(home)
  async function review() {
    while (work.length) {
      const {code,url,product}=work.shift()
      const meta = metadata(await (await read(url)).text(),discover)
      const missing = ['title','description','canonical'].filter(key=>!meta[key])
      if (product && !meta.alt) missing.push('alt')
      if (meta.title!==meta.shareTitle || meta.description!==meta.shareDescription) missing.push('sharing mismatch')
      if (meta.canonical) {
        const target=new URL(meta.canonical)
        if (decodeURI(target.pathname+target.search)!==decodeURI(url)) missing.push('canonical mismatch')
      }
      if (missing.length) console.log(lang,code,missing)
      rows.push({code,...meta,missing})
    }
  }
  await Promise.all([review(),review()])
  console.log(lang,rows.length,full?'pages,':'products,',rows.filter(r=>r.missing.length).length,'missing or mismatched')
  for (const key of ['title','description','canonical']) {
    const groups = Object.groupBy(rows.filter(r=>r[key]),r=>r[key].normalize('NFKC').replace(/\s+/gu,' ').toLowerCase())
    const duplicates = Object.values(groups).filter(g=>g.length>1)
    console.log(lang,key,duplicates.length,'duplicate groups',duplicates.map(g=>{
      const codes=g.map(r=>r.code).sort()
      return codes.length>6 && !process.argv.includes('--verbose') ? codes.slice(0,3).join(',')+' … ('+codes.length+')' : codes.join(',')
    }).sort())
  }
}
