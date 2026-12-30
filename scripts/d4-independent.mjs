// Local acceptance lab. Every run creates a new private copy. Never open a
// caller-supplied database, hostname or project. Only persist summaries.
import {makeFour} from './four-lab.mjs'
import {astro,root} from './runtime.mjs'
import {databaseFile} from './d1-install.mjs'
import {fingerprint,hash} from './d1-independent.mjs'
import {resolve,basename} from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as delay} from 'node:timers/promises'
import paths from '../src/site/paths.json' with {type:'json'}

export {hash}
export async function run(mode,test){
  const start=new Date()
  assert.equal(basename(root),'chia-lin-5-astro')
  const port={control:4658,pointer:4659,release:4668,browser:4669,restore:4658,cycle:4659,tree:4658}[mode]
  assert.ok([4658,4659,4668,4669].includes(port))
  const legacy=mode==='control'
  const project=makeFour('independent',port,{legacy})
  const {id,dir}=project
  const origin='http://localhost:'+port
  assert.equal(fs.realpathSync(dir),resolve(root,'.local',id))
  const source=legacy?resolve(root,'../chia-lin-4d1-astro'):root
  if(legacy) for(const folder of ['src','public']){
    const local=resolve(dir,folder)
    assert.equal(fs.realpathSync(local),local)
    fs.renameSync(local,resolve(dir,'.local','retained-'+folder))
    fs.cpSync(resolve(source,folder),local,{recursive:true,force:false,errorOnExist:true})
  }
  const files=fingerprint(dir)
  assert.deepEqual(files,fingerprint(source))
  const stem=resolve(root,'evidence/4d/independent-'+mode+'-'+id)
  const report={mode,start,id,port,node:process.version,legacy,files,steps:[],complete:false}
  fs.writeFileSync(stem+'.json',JSON.stringify(report),{flag:'wx'})
  const save=()=>fs.writeFileSync(stem+'.json',JSON.stringify(report,null,2)+'\n')
  const log=(step,out)=>{
    report.steps.push({step,at:new Date(),out})
    save()
    console.log(id,step,JSON.stringify(out).slice(0,180))
    return out
  }
  let stopped=true
  const offline=(fn,readOnly=true)=>{
    assert.ok(stopped)
    const db=new DatabaseSync(databaseFile(project),{readOnly})
    try{return fn(db)}finally{db.close()}
  }
  const read=async(path,opts={})=>{
    const url=new URL(path,origin)
    assert.equal(url.origin,origin)
    return fetch(url,{...opts,redirect:'manual'})
  }
  const client=()=>{
    const jar=new Map()
    return async(path,method='GET',data)=>{
      assert.match(path,/^\/(?:auth|dev|content|revisions)\//)
      const headers={origin,'X-EmDash-Request':'1',accept:'application/json',cookie:[...jar.values()].join('; ')}
      if(data!==undefined)headers['content-type']='application/json'
      const r=await read('/_emdash/api'+path,{method,headers,body:JSON.stringify(data)})
      for(const c of r.headers.getSetCookie())jar.set(c.split('=')[0],c.split(';')[0])
      const body=await r.json().catch(()=>null)
      return {status:r.status,code:body?.error?.code,data:body?.data}
    }
  }
  const serve=async fn=>{
    const server=await astro(project,'dev',port)
    stopped=false
    const request=client(),anonymous=client()
    const api=async(path,method,body)=>{
      const r=await request(path,method,body)
      assert.ok(r.status>=200&&r.status<300,'Unexpected response '+r.status+' '+(r.code??''))
      return r.data
    }
    try{
      await api('/auth/dev-bypass','POST',{})
      await fn({api,request,anonymous})
    }finally{
      await request('/auth/logout','POST',{}).catch(()=>{})
      await server.close()
      await delay(2300)
      stopped=true
      log('stopped',server.flags())
    }
  }
  const audit=label=>offline(db=>{
    const n=table=>db.prepare('SELECT count(*) n FROM '+table).get().n
    const news=hash(db.prepare("SELECT e.*,r.data FROM ec_news e JOIN revisions r ON r.id=e.draft_revision_id WHERE e.slug='article-2729'").get())
    const summary={news,edges:n('_emdash_content_references'),relations:n('_emdash_relations'),held:n('chia_reference_write'),
      guards:n("sqlite_schema WHERE name LIKE 'independent_%' AND type='trigger'"),integrity:db.prepare('PRAGMA integrity_check').get().integrity_check,
      foreignKeys:n('pragma_foreign_key_check'),uniqueIndex:n("sqlite_schema WHERE name='cl_d1_product_code' AND type='index'"),
      compared:0,ordered:0,mismatch:[],product:{}}
    const edges=db.prepare('SELECT e.child_group FROM _emdash_content_references e JOIN _emdash_relations t ON e.relation_id=t.id WHERE e.parent_group=? AND t.slug=? ORDER BY e.sort_order,e.id')
    for(const [owner,keys] of Object.entries({products:['categories','related'],product_categories:['parent'],homepages:['featured']})){
      const rows=db.prepare("SELECT e.*,r.data body FROM ec_"+owner+" e LEFT JOIN revisions r ON r.id=e.live_revision_id AND r.entry_id=e.id AND r.collection=? WHERE e.status='published' AND e.deleted_at IS NULL").all(owner)
      for(const row of rows){
        const revision=JSON.parse(row.body)
        assert.ok(revision)
        const live=legacy?revision._references:revision
        if(row.slug==='product-70')summary.product={live:row.live_revision_id,draft:row.draft_revision_id,body:hash(revision)}
        for(const key of keys){
          const values=legacy?edges.all(row.translation_group,owner+'_'+key).map(e=>e.child_group):JSON.parse(row[key])
          assert.ok(Array.isArray(values))
          summary.compared++
          summary.ordered+=values.length
          if(hash(values)!==hash(live[key]))summary.mismatch.push([row.slug,key])
        }
      }
    }
    log(label,summary)
    assert.equal(summary.integrity,'ok')
    assert.equal(summary.foreignKeys,0)
    assert.equal(summary.uniqueIndex,1)
    if(!legacy){assert.equal(summary.edges+summary.relations,0);assert.deepEqual(summary.mismatch,[])}
    return summary
  })
  const view=async label=>{
    const pair={}
    const text=async path=>{
      const r=await read(path)
      assert.equal(r.status,200,path)
      assert.match(r.headers.get('cache-control')??'',/no-store/)
      return r.text()
    }
    for(const [lang,prefix] of [['zh',''],['en','/en']]){
      const [raw,card,detail,old,next]=await Promise.all([prefix+'/index.json','/api/catalogue.json?lang='+lang+'&code=70',
        paths.products.find(x=>x.code==='70')[lang],paths.categories.find(x=>x.slug==='antidepressants')[lang],prefix+'/products/errr/'].map(text))
      const index=JSON.parse(raw)
      const row=index.find(x=>x.code==='70')
      const item=JSON.parse(card)[0]
      const payload=JSON.parse(detail.match(/window\.ChiaWP=(.+?); const edition/s)[1]).catalog.items.find(r=>r.code==='70')
      for(const key of ['title','group','subgroup','selectionVersion','productId'])assert.equal(payload[key],item[key],key)
      assert.equal(row.title,item.title)
      pair[lang]={index:hash(index),count:index.length,card:hash(item),edition:hash(item.selectionVersion),
        marked:item.title==='Independent-'+lang,groups:row.categories.map(c=>c.slug),
        old:old.includes('<article data-code="70"'),next:next.includes('<article data-code="70"'),
        related:[...detail.matchAll(/<article data-code="([^"]+)"/g)].map(m=>m[1])}
    }
    return log(label,pair)
  }
  try{
    const before=audit('baseline')
    assert.equal(before.compared,397)
    assert.equal(before.ordered,319)
    assert.equal(before.held+before.guards,0)
    assert.deepEqual(before.mismatch,[])
    await test({log,project,origin,mode,legacy,before,audit,view,stem,read,serve,offline})
    const final=audit('final')
    assert.equal(final.news,before.news)
    assert.equal(final.guards,0)
    assert.equal(final.held,Number(mode==='release'))
    assert.deepEqual(fingerprint(dir),files)
    report.complete=true
  }finally{report.end=new Date();save()}
}
export function outcome({status,code}){return {status,...(code?{code}:{})}}
