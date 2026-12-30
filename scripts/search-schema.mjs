import {lab,startDev} from './runtime.mjs'
import {readFileSync,writeFileSync,readdirSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {base} from './local.mjs'

const project=lab('search')
const file=resolve(project.dir,'cms/seed.json')
const manifest=JSON.parse(readFileSync(file))
const fields=['code','nhi','title_zh','title_en']
const searchFields=manifest.collections[0].fields.filter(f=>f.searchable).map(f=>f.slug)
for(const f of manifest.collections[0].fields) f.searchable=f.slug==='title_zh'
writeFileSync(file,JSON.stringify(manifest))
// Only this disposable 127.0.0.1 fixture exposes native search. No live service changes.
writeFileSync(resolve(project.dir,'src/middleware.ts'),"export const onRequest = (_, next) => next()\n")
const trace={id:project.id,started:new Date(),stages:{},changes:[]}
const save=()=>writeFileSync('evidence/search-schema.json',JSON.stringify(trace,null,2))
const {api,origin,server}=await startDev(project,4615)
const schema='/schema/collections/products'
const queries=['AC42570100','70','81','230','嘉胃樂','胃樂','Fluoxetine','fluox','4257','DEMOXQ','LABXYZ','Newlabel','新樣本','未准','PRIVATEWORD']
async function getFlags(){
  const f=await api(schema+'/fields')
  const stats=await api('/search/stats')
  const item=(await api(schema)).item
  return {supports:item.supports,flags:(f.items??f.fields).filter(x=>fields.includes(x.slug)).map(x=>[x.slug,x.searchable,x.indexed]),stats:stats.collections?.products??null}
}
async function change(path,method,data){
  const out=await api(path,method,data)
  trace.changes.push({path,status:api.trace.at(-1).status,action:data,detail:path.startsWith('/search/')?out:undefined})
}
async function stage(name,list=queries,withPublic=true){
  const s=trace.stages[name]={...await getFlags(),queries:{}}
  for(const q of list){
    const escaped=encodeURIComponent(q)
    const hit=await api(base+'?locale=zh-TW&q='+escaped)
    const result=s.queries[q]={admin:hit.items.map(x=>x.data.code).sort()}
    if(withPublic){
      const r=await fetch(origin+'/_emdash/api/search?q='+escaped+'&collections=products')
      const j=await r.json()
      const rows=j.data?.results??j.data?.items
      result.publicStatus=r.status
      result.native=rows?.map(x=>x.slug)??j.error?.code??Object.keys(j.data||{})
    }
  }
  console.log(name,s.supports.includes('search'),s.stats?.indexed,s.queries.AC42570100,s.queries['胃樂'])
  save()
}
try{
  await stage('before',['AC42570100','70','81','230','嘉胃樂','Fluoxetine'],false)
  await change(schema,'PUT',{supports:[...manifest.collections[0].supports,'search']})
  await stage('supportsOnly',['AC42570100','嘉胃樂'],false)
  await change('/search/enable','POST',{collection:'products',enabled:true})
  await stage('initialFTS',['AC42570100','70','81','230','嘉胃樂','胃樂','Fluoxetine'])
  for(const key of searchFields.filter(k=>k!=='title_zh'))await change(schema+'/fields/'+key,'PUT',{searchable:true})
  await stage('editedSchema')
  const data={code:'DEMOXQ',nhi:'LABXYZ',title_zh:'未准新樣本',title_en:'Newlabel PRIVATEWORD',english_enabled:false}
  const doc=await api(base,'POST',{slug:'test-search-new',locale:'zh-TW',data})
  const path=base+'/'+doc.item.id
  await stage('freshDraft',['DEMOXQ','Newlabel','LABXYZ','PRIVATEWORD'])
  await api(path+'/publish','POST',{_rev:(await api(path))._rev})
  await stage('freshPublished')
  await change('/search/rebuild','POST',{collection:'products'})
  await stage('manualRebuild')
  await change('/search/enable','POST',{collection:'products',enabled:false})
  await change(schema,'PUT',{supports:manifest.collections[0].supports})
  await stage('substring')
  await change(schema,'PUT',{supports:[...manifest.collections[0].supports,'search']})
  await change('/search/enable','POST',{collection:'products',enabled:true})
  trace.final=await getFlags()
  trace.complete=true
} finally {
  await api('/auth/logout','POST',{}).catch(()=>{})
  await server.close()
  save()
}
const d1=resolve(project.dir,'.local/db',project.id,'v3/d1/miniflare-D1DatabaseObject')
const name=readdirSync(d1).find(f=>f.endsWith('.sqlite')&&f!=='metadata.sqlite')
assert.ok(name)
const db=new DatabaseSync(resolve(d1,name),{readOnly:true})
try{
  trace.sqlite=db.prepare("SELECT type,name FROM sqlite_master WHERE name like '%products%' and type in ('index','trigger','table') ORDER BY name").all()
  trace.ftsColumns=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name like '%products%' AND sql like '%fts5(%'").all()
}finally{db.close()}
trace.finished=new Date()
save()
