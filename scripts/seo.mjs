import {parse} from 'parse5'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const x=JSON.parse(readFileSync('src/site/paths.json'))
const cases=Object.fromEntries(Object.entries(JSON.parse(readFileSync('evidence/screens/wp/metrics.json'))).filter(([k])=>k.endsWith('-1440')&&!k.includes('404')).map(([k,r])=>[k.slice(0,-5),r.path]))
for(const row of [...x.categories,...x.products])for(const lang of ['zh','en'])cases[lang+'-'+(row.code||'cat-'+row.id)]=row[lang]
const dir='.local/wp-ref/seo.json'
const wp=process.argv.includes('--wp')
const origin=wp?'http://127.0.0.1:53570':'http://localhost:4601'
const old=wp?{}:JSON.parse(readFileSync(dir))
const result={start:new Date(),count:0,whitespaceOnlyTitles:[],errors:[],mismatches:{title:[],description:[],ogType:[]}}
const entries=Object.entries(cases)
async function run(){
 while(entries.length){
  const [key,path]=entries.shift()
  const response=await fetch(origin+path)
  if(response.status!==200){result.errors.push({key,response:response.status});continue}
  const html=await response.text()
  const head=parse(html.slice(0,html.indexOf('</head>')+7)).childNodes.find(n=>n.tagName==='html').childNodes.find(n=>n.tagName==='head')
  function field(name){
   const node=head.childNodes.find(el=>el.tagName==='meta'&&el.attrs.some(a=>['property','name'].includes(a.name)&&a.value===name))
   return node?.attrs.find(a=>a.name==='content')?.value??''
  }
  const md={title:head.childNodes.find(n=>n.tagName==='title')?.childNodes[0]?.value??'',description:field('description'),ogType:field('og:type')}
  if(wp)old[key]=md
  else for(const attr of Object.keys(md)){
    if(md[attr]===old[key]?.[attr])continue
    // HTML collapses runs of ASCII whitespace in document.title by design.
    if(attr==='title'&&md.title.replace(/\s+/g,' ')===old[key]?.title?.replace(/\s+/g,' ')){
      result.whitespaceOnlyTitles.push(key)
    }else result.mismatches[attr].push(key)
  }
  if(++result.count%100===0)console.log(result.count)
 }
}
await Promise.all(Array.from({length:wp?1:2},run))
result.end=new Date()
console.log('records',result.count,'errors',result.errors.length,'mismatch',Object.entries(result.mismatches).map(([k,v])=>[k,v.length,v.slice(0,9)]))
writeFileSync(wp?dir:'evidence/seo.json',JSON.stringify(wp?old:result,null,2))
assert.equal(result.errors.length,0)
assert.ok(Object.values(result.mismatches).every(items=>!items.length))
