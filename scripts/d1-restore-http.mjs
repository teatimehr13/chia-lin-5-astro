import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,cpSync} from 'node:fs'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {makeFour} from './four-lab.mjs'
import {astro} from './runtime.mjs'
import {session} from './local.mjs'
const prior=process.argv[2]==='control'
const mode=prior?'control':'current'
const port=prior?4681:4682
const origin='http://localhost:'+port
const project=makeFour('restore',port,{version:'backup-4b/interactive',legacy:prior})
if(prior){
  for(const name of ['src','public']) cpSync('../chia-lin-4b-astro/'+name,resolve(project.dir,name),{recursive:true})
  const config=resolve(project.dir,'astro.config.mjs')
  writeFileSync(config,readFileSync(config,'utf8').replace('toolbar: false,',''))
}
const result={mode,lab:project.id,start:new Date(),samples:[],ok:false}
const sha=x=>createHash('sha256').update(x).digest('hex')
const out='evidence/4d/restore-'
const save=()=>writeFileSync(out+mode+'.json',JSON.stringify(result,null,2))
const clean=(k,v)=>['productId','selectionVersion'].includes(k)?undefined:v
const hash=data=>sha(JSON.stringify(data,clean).replaceAll(origin,'http://localhost'))
const apiGet=async path=>{
 const target=new URL(path,origin)
 assert.equal(target.origin,origin)
 const response=await fetch(target,{redirect:'manual'})
 assert.equal(response.status,200,path+' status '+response.status)
 return response
}
const json=async path=>(await apiGet(path)).json()
const html=async path=>(await apiGet(path)).text()
const snapshot=async (server,pass)=>{
 const api=await session({origin})
 const sample={pass,documents:{},paths:0}
 result.samples.push(sample)
 try {
  const {item:draft}=await api('/content/news/article-2729')
  assert.ok(draft.draftRevisionId)
  sample.draft=hash([draft.liveRevisionId,draft.draftRevisionId,draft.data])
  sample.menus=(await api('/menus?locale=zh-TW')).length
  assert.equal(sample.menus,2)
  const xml=await html('/sitemap.xml')
  sample.sitemap=hash(xml)
  sample.paths=[...xml.matchAll(/<loc>/g)].length
  for (const lang of ['zh','en']) {
   const prefix=lang==='zh'?'':'/en'
   const index=await json(prefix+'/index.json')
   sample[lang]={count:index.length,index:hash(index)}
   assert.equal(index.length,lang==='zh'?176:175)
   const cards=await json('/api/catalogue.json?lang='+lang)
   sample[lang].cards=hash(cards)
   if(!prior){
    assert.equal(new Set(cards.map(x=>x.productId)).size,cards.length)
    assert.ok(cards.every(c=>/^[a-z0-9]{26}$/i.test(c.productId)&&/^[a-f0-9]{32}$/.test(c.selectionVersion)))
   }
   const one=cards.find(x=>x.code==='70')
   const file=await apiGet(one.photo)
   const bytes=Buffer.from(await file.arrayBuffer())
   assert.ok(file.headers.get('content-type').startsWith('image/')&&bytes.length>200)
   sample[lang].photo=sha(bytes)
   const detail=index.find(x=>x.code==='70').url
   const paths=[prefix+'/',prefix+'/products/',detail,...(lang==='zh'?['/news/','/contact/','/privacy-policy/']:['/en/latest-news/','/en/contact-us/','/en/privacy/'])]
   for(const [i,path] of paths.entries()){
    const text=await html(path)
    const data=JSON.parse(text.match(/window.ChiaWP=(.*?); const edition=/s)[1])
    if(i===1)assert.equal(data.catalog.tree.length,44)
    sample.documents[lang+i]={page:data.page,digest:hash(data),tree:data.catalog.tree.length,cards:data.catalog.items.length}
   }
  }
  sample.sqlBusy=server.flags().sqliteBusy
 } finally {await api('/auth/logout','POST',{}).catch(()=>{})}
}
try {
 for(const pass of (prior?[0]:[0,1])){
  const server=await astro(project,'dev',port)
  try{await snapshot(server,pass)}
  finally{await server.close();save()}
 }
 if(!prior) {
  const baseline=JSON.parse(readFileSync(out+'control.json'))
  assert.equal(baseline.ok,true)
  const [a,b]=result.samples
  assert.deepEqual({...a,pass:1},b)
  result.restartSame=true
  assert.deepEqual(a,baseline.samples[0])
  result.controlSame=true
 }
 result.ok=true
}finally{result.end=new Date();save();console.log(mode,project.id,result.ok,result.samples.map(r=>r.paths))}
