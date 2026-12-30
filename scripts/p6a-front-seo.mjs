import {parse} from 'parse5'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

export async function verifySeo({call,report,sitemap}){
  const {origin}=report
  const paths=[...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>{
    const u=new URL(m[1])
    assert.equal(u.origin,origin)
    assert.equal(u.href,origin+u.pathname)
    return u.pathname
  })
  assert.equal(paths.length,466)
  assert.equal(new Set(paths).size,466)
  const extra=['/products/?q=TRIAL-175','/en/products/?catalog_page=15','/news/?news_page=2','/en/latest-news/?news_page=2','/products/?preview=1']
  const missing=['/drug/trial-product-176/','/products/trial-category-044/','/en/trial-news-007/','/en/products/?catalog_page=16']
  const seo=report.seo={mapped:paths.length,extra,missing,pages:0,reciprocal:0}
  const pairs={}
  for(const path of [...paths,...extra,...missing]){
    const res=await call(path)
    const html=await res.text()
    assert.equal(res.status,missing.includes(path)?404:200,path)
    assert.match(res.headers.get('x-robots-tag')||'',/noindex/,path)
    assert.match(res.headers.get('cache-control')||'',/private.*no-store/,path)
    const nodes=parse(html.slice(0,html.indexOf('</head>')+7)).childNodes.find(n=>n.tagName==='html')?.childNodes.find(n=>n.tagName==='head')?.childNodes||[]
    const attrs=nodes.filter(n=>n.attrs).map(n=>Object.fromEntries(n.attrs.map(x=>[x.name,x.value])))
    const canonical=attrs.filter(n=>n.rel==='canonical').map(n=>n.href)
    const lang=Object.fromEntries(attrs.filter(n=>n.hreflang).map(n=>[n.hreflang,n.href]))
    assert.match(attrs.find(n=>n.name==='robots')?.content||'',/noindex/,path)
    if(missing.includes(path)){
      assert.equal(canonical.length,0,path)
      assert.deepEqual(lang,{},path)
    }else{
      const expected=origin+path.split('?preview=')[0]
      assert.deepEqual(canonical,[expected],path)
      assert.equal(attrs.find(n=>n.property==='og:url')?.content,expected,path)
      const en=path.startsWith('/en/')
      assert.equal(lang[en?'en':'zh-TW'],expected,path)
      assert.equal(lang['x-default'],lang['zh-TW']||expected,path)
      if(paths.includes(path)){
        const peer=new URL(lang[en?'zh-TW':'en'])
        assert.equal(peer.origin,origin)
        assert.equal(peer.href,origin+peer.pathname)
        assert(paths.includes(peer.pathname))
        assert.notEqual(peer.pathname.startsWith('/en/'),en)
        pairs[path]=peer.pathname
      }
    }
    seo.pages++
  }
  for(const [path,peer] of Object.entries(pairs)){
    assert.equal(pairs[peer],path)
    seo.reciprocal++
  }
  seo.pairsSha256=createHash('sha256').update(JSON.stringify(pairs)).digest('hex')
  console.log('SEO',seo.pages,seo.reciprocal)
}
