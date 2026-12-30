// No auth. Verify the actual HTML, not the view model. Never rewrite CMS data.
import {createHash} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {parse} from 'parse5'
import {origin} from './local.mjs'
import products from '../fixtures/full/products.json' with {type:'json'}
import categories from '../fixtures/full/categories.json' with {type:'json'}
import source from '../evidence/source175.json' with {type:'json'}
const doc={started:new Date(),pages:[],images:[],details:[],terms:[],searches:[],indexes:[],errors:[],requests:0}
const save=()=>writeFileSync('evidence/catalog175.json',JSON.stringify(doc,null,2))
const attr=(el,k)=>el?.attrs?.find(a=>a.name===k)?.value
function all(node,name){
  const hit=name.startsWith('.')?attr(node,'class')===name.slice(1):node?.tagName===name
  return [...(hit?[node]:[]),...(node?.childNodes??[]).flatMap(n=>all(n,name))]
}
const text=el=>el?.value??(el?.childNodes??[]).map(text).join('')
const fmt=s=>String(s??'').trim().replace(/\s+/g,' ')
const codes=rows=>rows.map(r=>r.data.code)
const actual=tree=>all(tree,'li').map(n=>attr(n,'data-code')).filter(Boolean)
const groups=new Map(categories.map(c=>[c.slug,c.data]))
const hashs=new Map()
const get=async(path,status=200)=>{
  assert.equal(new URL(path,origin).origin,origin)
  const r=await fetch(origin+path,{redirect:'manual',signal:AbortSignal.timeout(30000)})
  doc.requests++
  assert.equal(r.status,status,path)
  return r
}
const page=async path=>parse(await (await get(path)).text())
const check=(actual,expected,tag)=>{
  try{assert.deepEqual(actual,expected)}catch{doc.errors.push(tag)}
}
const testLang=async lang=>{
  const p=lang==='zh'?'':'/en'
  const rows=products.filter(i=>lang==='zh'||i.data.english_enabled&&i.data.title_en)
  const index=await (await get(p+'/index.json')).json()
  check(index.map(r=>r.code),codes(rows),lang+' index order')
  for(const [i,row] of rows.entries()){
    const {slug,data,references}=row
    const item=index[i]
    const names=references.categories.map(slug=>({slug,title:groups.get(slug)['title_'+lang]}))
    check(item,{slug,code:data.code,title:data['title_'+lang],nhi:data.nhi,categories:names,url:p+'/products/'+slug+'/'},lang+' index '+slug)
  }
  doc.indexes.push({lang,length:index.length})
  for(const size of [12,24,48]){
    const ids=[]
    for(let i=1;i<=Math.ceil(rows.length/size);i++){
      const path=p+'/products/?size='+size+'&page='+i
      const dom=await page(path)
      const sl=codes(rows.slice((i-1)*size,i*size))
      const got=actual(dom)
      check(got,sl,path)
      ids.push(...got)
      const href=rel=>attr(all(dom,'a').find(e=>attr(e,'rel')===rel),'href')
      check(!!href('next'),i*size<rows.length,path+' next')
      check(!!href('prev'),i>1,path+' prev')
      doc.pages.push({path,got})
    }
    check(ids,codes(rows),lang+size+' all pages')
    await get(p+'/products/?size='+size+'&page='+(Math.ceil(rows.length/size)+1),404)
  }
  for(const {slug,data} of categories){
    const list=rows.filter(r=>r.references.categories.includes(slug))
    const path=p+'/categories/'+slug+'/'
    const dom=await page(path+'?size=48')
    check(fmt(text(all(dom,'h1')[0])),fmt(data['title_'+lang]),path+' title')
    check(actual(dom),codes(list),path+' membership')
    doc.terms.push({lang,slug,count:list.length})
  }
  const lower=s=>s.normalize('NFKC').toLowerCase()
  for(const q of ['70','81','230','AC42570100','ＡＣ４２５７０１００','4257','嘉胃樂','胃樂','fluox','A038776100','no-SUCH-sample-175']){
    const expected=rows.filter(({data:d})=>[d.code,d.nhi,d['title_'+lang]].some(x=>lower(x).includes(lower(q))))
    const got=actual(await page(p+'/search/?size=48&q='+encodeURIComponent(q)))
    check(got,codes(expected),lang+' search '+q)
    doc.searches.push({lang,q,got})
  }
  save()
  for(const [i,row] of rows.entries()){
    const {slug,data:d,references}=row
    const path=p+'/products/'+slug+'/'
    const dom=await page(path)
    const values=Object.fromEntries(all(dom,'div').filter(node=>attr(node,'data-field')).map(node=>[attr(node,'data-field'),fmt(text(all(node,'dd')[0]))]))
    check(attr(all(dom,'article')[0],'data-code'),d.code,path+' id')
    check(fmt(text(all(dom,'h1')[0])),fmt(d['title_'+lang]),path+' title')
    check(fmt(text(all(dom,'.description')[0])),fmt(d['description_'+lang]),path+' description')
    for(const k of ['code','nhi','ingredient','specification','indication','dosage','notes']){
      check(values[k]??'',fmt(d[k+'_'+lang]??d[k]),path+' '+k)
    }
    const packs=d.packs.map(r=>[String(r.amount),r.unit,r.capacity].filter(Boolean).join(' ')).join(' / ')
    check(values.packs??'',fmt(packs),path+' packs')
    check(all(dom,'.category').flatMap(n=>all(n,'a').map(a=>attr(a,'href'))),references.categories.map(slug=>p+'/categories/'+slug+'/'),path+' labels')
    check(attr(all(dom,'link').find(l=>attr(l,'rel')==='canonical'),'href'),origin+path,path+' canonical')
    check(all(dom,'link').filter(l=>attr(l,'hreflang')).map(l=>attr(l,'hreflang')),['zh-TW','en','x-default'],path+' hreflang')
    const files=all(dom,'img').map(x=>attr(x,'src'))
    const expect=source.products.find(r=>r.code===d.code).images
    check(files.length,expect.length,path+' image count')
    for(const [j,file] of files.entries()){
      assert.match(file,/^\/_emdash\/api\/media\/file\//)
      if(!hashs.has(file)){
        const bytes=await (await get(file)).arrayBuffer()
        const sha256=createHash('sha256').update(new Uint8Array(bytes)).digest('hex')
        hashs.set(file,sha256)
        doc.images.push({sha256,bytes:bytes.byteLength})
      }
      check(hashs.get(file),expect[j]?.sha256,path+' image #'+j)
    }
    doc.details.push({lang,code:d.code,photos:files.length,packages:d.packs.length})
    if((i+1)%50===0){save();console.log(lang,i+1,doc.errors.length)}
  }
}
try{
  for(const lang of ['zh','en'])await testLang(lang)
  const xml=await (await get('/sitemap.xml')).text()
  const urls=Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g),m=>m[1])
  const expected=['','/en'].flatMap(prefix=>['/','/products/',...products.map(r=>'/products/'+r.slug+'/'),...categories.map(c=>'/categories/'+c.slug+'/')].map(s=>origin+prefix+s))
  doc.sitemap=urls.length
  check(urls.sort(),expected.sort(),'sitemap')
  check(hashs.size,211,'distinct image URLs')
  for(const path of ['/fixtures/full/products.json','/fixtures/full/images/70-1.jpg','/evidence/source175.json'])await get(path,403)
  doc.completed=true
} finally {
  doc.finished=new Date()
  save()
  console.log('requests',doc.requests,'details',doc.details.length,'differences',doc.errors.length,doc.errors.slice(0,9))
}
assert.deepEqual(doc.errors,[])
