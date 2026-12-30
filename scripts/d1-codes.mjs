import {startFour} from './four-lab.mjs'
import {astro} from './runtime.mjs'
import {session} from './local.mjs'
import {databaseFile} from './d1-install.mjs'
import {DatabaseSync} from 'node:sqlite'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'

const port=4683
const lab=await startFour('dupes',port,{version:'backup-4b/interactive'})
let {api,server}=lab
const {origin,project}=lab
const result={lab:project.id,start:new Date(),ok:false,steps:[]}
const save=()=>writeFileSync('evidence/4d/codes.json',JSON.stringify(result,null,2))
function log(name,info){result.steps.push({name,info});console.log(name,info);save()}
async function status(p,action,rev) {
 try {await api(p+'/'+action,'POST',{_rev:rev});return [200]}
 catch(e) {return [e.status,e.message.match(/"code":"(\w+)"/)?.[1]]}
}
const base='/content/products/'
const visible=async lang=> {
 const r=await fetch(origin+lang+'/index.json')
 assert.equal(r.status,200)
 return r.json()
}
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const baseline=async()=>hash([await visible(''),await visible('/en')])
const stage=async(p,body)=>api(p,'PUT',{...body,_rev:(await api(p))._rev})
const act=async(p,a)=>status(p,a,(await api(p))._rev)
try {
 const old=await api('/content/news/article-2729')
 const original=(await api(base+'product-70')).item
 const p=base+original.id
 const initial=await baseline()
 const target=(await api('/content/product_categories?limit=100')).items.find(t=>t.status==='published'&&t.data.title_en&&!['nervous','antidepressants'].includes(t.slug))
 assert.ok(target)
 const group=target.translationGroup||(await api('/content/product_categories/'+target.id)).item.translationGroup
 assert.ok(group&&!original.data.categories.includes(group))
 await stage(p,{data:{code:'81',title_zh:'DUPLICATE-LIVE',categories:[group]}})
 const conflict=await act(p,'publish')
 assert.deepEqual(conflict,[409,'PRODUCT_CODE_TAKEN'])
 const rejected=(await api(p)).item
 assert.equal(rejected.liveRevisionId,original.liveRevisionId)
 assert.ok(rejected.draftRevisionId)
 assert.deepEqual(rejected.data.categories,[group])
 assert.equal(await baseline(),initial)
 assert.deepEqual(await act(p,'discard-draft'),[200])
 assert.equal(await baseline(),initial)
 log('same draft changes code, title and categories, rejected before reference promotion and discard succeeds',{conflict,untouched:true})
 const copies=[]
 for(const n of [0,1]){
  const d=await api(p+'/duplicate','POST',{})
  const c=base+(d.item??d).id
  const change={slug:'lab-code-'+n,data:{title_zh:'LAB '+n}}
  await stage(c,change)
  assert.deepEqual(await act(c,'publish'),[409,'PRODUCT_CODE_TAKEN'])
  if(!n){
   await stage(c,{data:{code:'LAB,99'}})
   assert.deepEqual(await act(c,'publish'),[422,'PRODUCT_CODE_INVALID'])
  }
  await stage(c,{data:{code:n?'lab-99':'LAB-99'}})
  copies.push({path:c,rev:(await api(c))._rev})
 }
 log('two native duplicates and invalid code stopped',{duplicate:409,invalid:422})
 const race=await Promise.all(copies.map(c=>status(c.path,'publish',c.rev)))
 assert.deepEqual(race.map(x=>x[0]).sort(),[200,409])
 const win=race.findIndex(x=>x[0]===200)
 const a=copies[win].path,b=copies[1-win].path
 const count=async()=>(await visible('')).filter(x=>x.code.toLowerCase()==='lab-99').length
 assert.equal(await count(),1)
 assert.deepEqual(await act(b,'publish'),[409,'PRODUCT_CODE_TAKEN'])
 log('concurrent publish of same code ignoring case + loser manual retry',{race,live:1,retry:409})
 await api(a,'DELETE')
 assert.equal(await count(),0)
 assert.deepEqual(await act(b,'publish'),[200])
 await api(a+'/restore','POST',{})
 assert.equal((await api(a)).item.status,'draft')
 assert.deepEqual(await act(a,'publish'),[409,'PRODUCT_CODE_TAKEN'])
 assert.equal(await count(),1)
 log('trash, new assignment, original restored as draft and re-publication denied',{live:1,restored:'draft'})
 await api('/auth/logout','POST',{});await server.close()
 // workerd may still have the Windows WAL handle briefly after the parent exits.
 await new Promise(resolve=>setTimeout(resolve,2800))
 const db=new DatabaseSync(databaseFile(project))
 try {
  assert.equal(db.prepare('select count(*) n from chia_reference_write').get().n,0)
  assert.equal(db.prepare('pragma integrity_check').get().integrity_check,'ok')
  db.exec('BEGIN')
  assert.throws(()=>db.prepare("update ec_products set code='81' where code='70' and status='published'").run(),/UNIQUE constraint failed/)
  db.exec('ROLLBACK')
  const drift=db.prepare(`select count(*) n from ec_products p left join revisions r on r.id=p.live_revision_id
    where p.status='published' and p.deleted_at is null and
    (json_extract(r.data,'$.categories') IS NOT json(p.categories)
      OR json_extract(r.data,'$.related') IS NOT json(p.related))`).get().n
  assert.equal(drift,0)
  log('offline final-row fallback constraint and ordered categories',{unique:true,drift})
 } finally {db.close()}
 server=await astro(project,'dev',port)
 api=await session({origin})
 assert.equal(await count(),1)
 assert.equal((await api('/content/news/article-2729'))._rev,old._rev)
 assert.deepEqual(await act(a,'publish'),[409,'PRODUCT_CODE_TAKEN'])
 log('restart',{live:1,reviewHeld:true})
 result.ok=true
}finally{await api('/auth/logout','POST',{}).catch(()=>{});await server.close();result.end=new Date();save()}
