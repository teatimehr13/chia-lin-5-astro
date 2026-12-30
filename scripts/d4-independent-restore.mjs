// Demonstrate a private, stopped local restore with a non-empty order, and
// two concurrent editorial states. No simulator KV or session store copied.
import {run,hash,outcome} from './d4-independent.mjs'
import {installD4} from './d4-model.mjs'
import {databaseFile} from './d1-install.mjs'
import assert from 'node:assert/strict'
import {DatabaseSync,backup} from 'node:sqlite'
import {resolve,relative,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import fs from 'node:fs'

const local=p=>resolve(p.dir,'.local/db',p.id,'v3')
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const scan=root=>{
  const files=fs.readdirSync(root,{recursive:true,withFileTypes:true}).map(f=>{
    assert.ok(f.isFile()||f.isDirectory())
    if(f.isDirectory())return
    const path=resolve(f.parentPath,f.name)
    assert.equal(fs.realpathSync.native(path),path)
    return [relative(root,path),fs.statSync(path).size,sha(path)]
  }).filter(Boolean).sort(([a],[b])=>a.localeCompare(b))
  return {files:files.length,bytes:files.reduce((sum,[,n])=>sum+n,0),manifest:hash(files)}
}
const snapshot=db=>{
  const row=db.prepare("SELECT e.id,e.live_revision_id live,e.draft_revision_id draft, e.categories, e.related,r.data current,d.data pending FROM ec_products e JOIN revisions r ON r.id=e.live_revision_id JOIN revisions d ON d.id=e.draft_revision_id WHERE e.slug='product-70'").get()
  const show=(o)=>({categories:o.categories,related:o.related})
  const current=show(JSON.parse(row.current)),pending=show(JSON.parse(row.pending))
  assert.deepEqual(current,{categories:JSON.parse(row.categories),related:JSON.parse(row.related)})
  assert.ok(current.related.length===3&&pending.related.length===2)
  const all={}
  for(const table of ['ec_products','ec_product_categories','ec_homepages','ec_site_settings','ec_site_pages','ec_news','ec_news_categories','revisions','media','_emdash_menus','_emdash_menu_items','_emdash_fields']){
    const rows=db.prepare('SELECT * FROM '+table+' ORDER BY id').all()
    all[table]={n:rows.length,sha256:hash(rows)}
  }
  return {live:row.live,draft:row.draft,current:hash(current),pending:hash(pending),all}
}
await run('restore',async source=>{
  let route,draft,selected,baseline,photo,retained,live
  const image=async lab=>{
    const cards=await (await lab.read('/api/catalogue.json?lang=zh&code=70')).json()
    const r=await lab.read(cards[0].photo)
    assert.equal(r.status,200)
    return createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex')
  }
  await source.serve(async({api})=>{
    const base='/content/products/'
    const p=await api(base+'product-70')
    route=base+p.item.id
    const id=async slug=>(await api(base+'product-'+slug)).item.translationGroup
    const related=await Promise.all(['235','233','234'].map(id))
    const category=(await api('/content/product_categories/errr')).item.translationGroup
    const change=await api(route,'PUT',{_rev:p._rev,data:{related,categories:[category],title_zh:'Independent-zh',title_en:'Independent-en'}})
    await api(route+'/publish','POST',{_rev:change._rev})
    live=await api(route)
    assert.equal(live.item.liveRevisionId,change.item.draftRevisionId)
    baseline=await source.view('published nonempty order')
    for(const x of Object.values(baseline))assert.deepEqual(x.related,['235','233','234'])
    retained=await id('81')
    selected={related:[retained,related[0]],categories:p.item.data.categories,title_zh:'Pending-zh',title_en:'Pending-en'}
    draft=await api(route,'PUT',{_rev:live._rev,data:selected})
    assert.deepEqual(await source.view('pending order remains private'),baseline)
    photo=await image(source)
  })
  const before=source.log('source tables',source.offline(snapshot))
  const model=installD4(source.project)
  assert.ok(!model.converted)
  assert.ok(model.after.pending.includes('product-70')&&model.after.pending.includes('article-2729'))
  const folder=resolve(source.project.dir,'.local/acceptance')
  fs.mkdirSync(folder)
  const file=resolve(folder,'offline.sqlite')
  const src=databaseFile(source.project)
  const db=new DatabaseSync(src,{readOnly:true})
  try{await backup(db,file)}finally{db.close()}
  const bucket=resolve(local(source.project),'r2')
  const objects=resolve(folder,'r2')
  const listing=scan(bucket)
  fs.cpSync(bucket,objects,{recursive:true,force:false,errorOnExist:true})
  assert.deepEqual(scan(objects),listing)
  const inventory=source.log('private backup',{database:sha(file),size:fs.statSync(file).size,objects:listing,photo,walBytes:fs.existsSync(src+'-wal')?fs.statSync(src+'-wal').size:0})
  await run('cycle',async target=>{
    const root=local(target.project),dbPath=databaseFile(target.project)
    const original=resolve(target.project.dir,'.local/retained-original')
    assert.equal(fs.realpathSync.native(root),root)
    assert.equal(dirname(dirname(dirname(dbPath))),root)
    assert.ok(!fs.existsSync(original))
    fs.renameSync(root,original)
    fs.mkdirSync(dirname(dbPath),{recursive:true})
    fs.copyFileSync(file,dbPath,fs.constants.COPYFILE_EXCL)
    fs.cpSync(objects,resolve(root,'r2'),{recursive:true,force:false,errorOnExist:true})
    assert.deepEqual(scan(resolve(root,'r2')),listing)
    assert.equal(sha(dbPath),inventory.database)
    const restored=target.log('restored tables',target.offline(snapshot))
    assert.deepEqual(restored,before)
    const verify=installD4(target.project)
    assert.ok(!verify.converted)
    assert.deepEqual(verify.after,model.after)
    target.log('restored clean',{from:source.project.id,ordered:model.after.ordered,drafts:model.after.pending.length,sessionCopied:fs.existsSync(resolve(root,'kv')),integrity:verify.integrity})
    await target.serve(async({api,request})=>{
      const row=await api(route)
      assert.equal(row._rev,draft._rev)
      assert.equal(row.item.draftRevisionId,draft.item.draftRevisionId)
      assert.equal(row.item.liveRevisionId,live.item.liveRevisionId)
      for(const [key,value] of Object.entries(selected))assert.deepEqual(row.item.data[key],value)
      assert.deepEqual(await target.view('after restore, before writing'),baseline)
      assert.equal(await image(target),photo)
      const old=outcome(await request(route+'/publish','POST',{_rev:live._rev}))
      const gone=outcome(await request('/content/products/'+retained,'DELETE'))
      assert.equal(old.status,409)
      assert.equal(gone.code,'PRODUCT_IN_USE')
      const now=await api(route)
      assert.equal(now._rev,row._rev)
      const reviewed=outcome(await request(route+'/publish','POST',{_rev:draft._rev}))
      assert.equal(reviewed.status,200)
      target.log('restored guard and review',{old,gone,reviewed})
      const result=await api(route)
      assert.equal(result.item.liveRevisionId,draft.item.draftRevisionId)
      assert.equal(result.item.draftRevisionId,null)
      for(const val of Object.values(await target.view('new pending version approved'))){
        assert.deepEqual(val.related,['81','235'])
        assert.deepEqual(val.groups,['nervous','antidepressants'])
        assert.ok(val.old&&!val.next)
      }
    })
    source.log('destination checked',{target:target.project.id})
  })
  assert.deepEqual(source.offline(snapshot),before)
})
