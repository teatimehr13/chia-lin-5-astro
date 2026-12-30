// Verify only secondary, private offline copies. Never use a supplied SQLite path.
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { resolve, basename } from 'node:path'
import assert from 'node:assert/strict'
import { allowsEnglish, missingEnglish } from '../src/locale/rules.mjs'
import paths from '../src/site/paths.json' with { type: 'json' }

const startedUTC = new Date().toISOString()
const tag = process.argv[2] || '4b'
assert.match(tag,/^[a-z0-9-]{1,24}$/)
const project = resolve(import.meta.dirname,'..')
assert.equal(basename(project),'chia-lin-4d1-astro')
const local = resolve(project,'.local')
const root = resolve(local,'restored-'+tag)
const evidence = resolve(project,'evidence/4d1/backup-'+tag)
const record = JSON.parse(fs.readFileSync(evidence+'.json'))
const hash = (data,algo='sha256') => createHash(algo).update(data).digest('hex')
const digest = data => hash(JSON.stringify(data))
const count = (rows,predicate) => rows.filter(predicate).length
const expected = { products:176, product_categories:44, news:6, news_categories:4, homepages:1, site_pages:1, site_settings:1 }
const names = Object.keys(expected)

function manifest(dir, path='', output=[]) {
  const abs=resolve(dir,path)
  const st=fs.lstatSync(abs)
  if(st.isDirectory()) {
    for(const name of fs.readdirSync(abs).sort()) manifest(dir,path?path+'/'+name:name,output)
  } else {
    assert(st.isFile() && st.nlink===1 && abs===fs.realpathSync(abs),'Expected an independent file')
    output.push([path,st.size,hash(fs.readFileSync(abs))])
  }
  return output
}
assert.equal(fs.realpathSync(root),root)
const raw=manifest(resolve(local,'backup-'+tag,'interactive'))
assert.equal(digest(raw),record.sha256PathSizeContentManifest.archived)
const prepared=resolve(local,'prepared')
const test=resolve(root,'prepared')
if(!fs.existsSync(test)) {
  assert.equal(digest(manifest(prepared)),record.prepared.copy)
  fs.cpSync(prepared,test,{recursive:true,force:false,errorOnExist:true})
  assert.equal(digest(manifest(test)),record.prepared.original)
}
const withoutSHM = m => digest(m.filter(([key])=>!key.endsWith('.sqlite-shm')))
function verifyFiles(dir,baseline) {
  const current=manifest(dir)
  const addedEmptyWAL = ([key,size])=>key.endsWith('.sqlite-wal') && !size && !baseline.some(([k])=>k===key)
  assert.equal(withoutSHM(current.filter(r=>!addedEmptyWAL(r))),withoutSHM(baseline),'Offline contents have drifted')
  return {newEmptyWAL:count(current,addedEmptyWAL),newOrChangedSHM:count(current,([key,,h])=>key.endsWith('.sqlite-shm') && !baseline.some(([k,,v])=>k===key && v===h))}
}

function inspect(dir,baseline) {
  const beforeSHM=verifyFiles(dir,baseline)
  const result={databases:0,integrityOK:0,foreignKeyViolations:0,migratedD1:0,objectStores:0}
  let cms,objects
  for(const [key] of baseline.filter(([k])=>k.endsWith('.sqlite'))) {
    const db=new DatabaseSync(resolve(dir,key),{readOnly:true})
    try {
      db.exec('pragma query_only=ON')
      const all=(sql,...params)=>db.prepare(sql).all(...params)
      const tables=all("select name from sqlite_schema where type='table'").map(r=>r.name)
      result.databases++
      const check=all('pragma integrity_check')
      if(check.length===1 && check[0].integrity_check==='ok') result.integrityOK++
      result.foreignKeyViolations+=all('pragma foreign_key_check').length
      if(key.startsWith('v3/d1/') && tables.includes('ec_news_categories')) {
        result.migratedD1++
        assert.deepEqual(tables.filter(t=>t.startsWith('ec_')).sort(),names.map(n=>'ec_'+n).sort())
        cms=content(all)
      }
      if(key.startsWith('v3/r2/') && tables.includes('_mf_objects')){
        result.objectStores++
        objects=all('select key,blob_id,size,etag from _mf_objects order by key')
      }
    } finally { db.close() }
  }
  assert(result.migratedD1===1 && result.objectStores===1,'Ambiguous D1 or R2 store')
  const blobs=new Map(baseline.filter(([k])=>/^v3\/r2\/[^/]+\/blobs\/[^/]+$/.test(k)).map(([key])=>[basename(key),key]))
  const media={ready:count(cms.media,m=>m.status==='ready'),records:cms.media.length,objects:objects.length,blobs:blobs.size,
    originalBytes:0,matched:0,storageKeyCount:new Set(cms.media.map(m=>m.storage_key)).size}
  const originals=[]
  for(const m of cms.media){
    const obj=objects.find(o=>o.key===m.storage_key)
    const key=blobs.get(obj?.blob_id)
    if(!key)continue
    const data=fs.readFileSync(resolve(dir,key))
    // Local Miniflare ETag and installed EmDash content_hash formats. SHA-256 for the backup itself.
    if(obj.size===data.length && m.size===data.length && obj.etag===hash(data,'md5') && m.content_hash==='sha1:'+hash(data,'sha1')){
      media.matched++
      media.originalBytes+=data.length
      originals.push([m.storage_key,hash(data)])
    }
  }
  cms.fingerprints.originals=digest(originals)
  const afterSHM=verifyFiles(dir,baseline)
  return {report:{...result,...cms.report,media,changedSHM:{beforeSHM,afterSHM}},fingerprints:cms.fingerprints}
}

function content(all) {
  const fields=all('select c.slug collection,f.slug,f.type from _emdash_fields f join _emdash_collections c on c.id=f.collection_id order by c.slug,f.sort_order,f.id')
  const revisions=all('select * from revisions order by id')
  const revs=new Map(revisions.map(r=>[r.id,r]))
  const media=all('select id,status,storage_key,size,content_hash from media order by id')
  const fingerprints={}
  const report={collections:{},revisions:revisions.length,references:{},fieldCount:fields.length,
    livePointers:0,draftPointers:0,invalidPointers:0,invalidMediaLinks:0,mediaLinks:0,missingTopic:0,
    liveFieldMismatches:0,liveTopicMismatches:0,scheduled:0}
  const topic=n=>n.topic_key || n.topics?.[0]?.key || '-'
  const sources={}, linked=new Set()
  function checkImages(value) {
    if(!value || typeof value!=='object')return
    const storage=value.meta?.storageKey || value.storageKey
    if(value.meta?.storageKey || value.id && (storage || value.provider)){
      report.mediaLinks++
      const found=media.find(m=>m.id===value.id && m.storage_key===storage)
      if(!found)report.invalidMediaLinks++
      else linked.add(found.id)
    }
    for(const nested of Object.values(value))checkImages(nested)
  }
  for(const name of names){
    const rows=all('select * from ec_'+name+' order by id')
    fingerprints[name]=digest(rows)
    const schema=fields.filter(f=>f.collection===name)
    report.collections[name]={fields:schema.length,rows:rows.length,published:count(rows,r=>r.status==='published' && !r.deleted_at),
      trash:count(rows,r=>r.deleted_at),drafts:count(rows,r=>r.draft_revision_id)}
    for(const row of rows) {
      if(row.scheduled_at)report.scheduled++
      for(const f of schema) {
        if(['image','repeater','portableText'].includes(f.type) && typeof row[f.slug]==='string')row[f.slug]=JSON.parse(row[f.slug])
        if(f.type==='boolean' && row[f.slug]!=null)row[f.slug]=!!row[f.slug]
      }
      checkImages(row)
      for(const slot of ['live','draft']){
        const id=row[slot+'_revision_id']
        if(!id && slot==='draft')continue
        const rev=revs.get(id)
        if(!rev || rev.collection!==name || rev.entry_id!==row.id){report.invalidPointers++; continue}
        row[slot]=JSON.parse(rev.data)
        report[slot+'Pointers']++
        if(slot==='draft')checkImages(row.draft)
      }
      if(row.live)for(const {slug,type} of schema) {
        const saved = type==='boolean' && row.live[slug]!=null ? !!row.live[slug] : row.live[slug]
        if(type!=='reference' && digest(row[slug]??null)!==digest(saved??null))report.liveFieldMismatches++
      }
    }
    sources[name]=rows
    fingerprints[name+'Content']=digest(rows.map(r=>[r.slug,r.status,r.live,r.draft]).sort(([a],[b])=>a.localeCompare(b)))
  }
  report.distinctMediaLinked=linked.size
  const story=sources.news.filter(r=>r.slug==='article-2729')
  report.pendingStory=story.length===1 && !!story[0].draft && !!story[0].live &&
    story[0].draft_revision_id!==story[0].live_revision_id && digest(story[0].draft)!==digest(story[0].live)
  for(const row of sources.news){
    if(topic(row)!==topic(row.live))report.liveTopicMismatches++
    for(const n of [row,row.draft].filter(Boolean)){
      if(topic(n)!=='-' && !sources.news_categories.some(t=>t.slug===topic(n) && t.status==='published' && !t.deleted_at))report.missingTopic++
    }
  }
  const special=sources.products.filter(p=>p.code==='123456')
  report.knownProductChineseOnly=special.length===1 && !!special[0].title_zh && !allowsEnglish('products',special[0])
  report.missingEnglishFields=special.length===1?missingEnglish('products',special[0]):[]
  report.uniqueCodes=new Set(sources.products.map(r=>r.code?.trim())).size
  const relations=all('select * from _emdash_relations order by slug')
  const links=all('select * from _emdash_content_references order by sort_order,id')
  report.edgeCount=links.length
  report.unknownRelations=count(links,e=>!relations.some(r=>r.id===e.relation_id))
  for(const rel of relations){
    const parent=sources[rel.parent_collection],child=sources[rel.child_collection]
    const key=rel.slug.slice(rel.parent_collection.length+1)
    const edges=links.filter(e=>e.relation_id===rel.id)
    const info={parents:parent.length,edges:edges.length,missingSnapshot:0,differentSet:0,differentOrder:0,
      orphans:count(edges,e=>!parent.some(r=>r.translation_group===e.parent_group) || !child.some(r=>r.translation_group===e.child_group))}
    for(const r of parent){
      const original=r.live?._references?.[key]
      const read=edges.filter(e=>e.parent_group===r.translation_group).map(e=>e.child_group)
      if(!Array.isArray(original))info.missingSnapshot++
      else if(digest(original.toSorted())!==digest(read.toSorted())) info.differentSet++
      else if(digest(original)!==digest(read)) info.differentOrder++
    }
    report.references[rel.slug]=info
  }
  for(const table of ['_emdash_collections','_emdash_fields','_emdash_menus','_emdash_menu_items','media']){
    const rows=all('select * from '+table+' order by id')
    fingerprints[table]=digest(rows)
    if(table==='_emdash_menus')report.menus=rows.length
    if(table==='_emdash_menu_items')report.menuItems=rows.length
  }
  Object.assign(fingerprints,{revisions:digest(revisions),relations:digest(relations),links:digest(links),
    fieldNamesAndTypes:digest(fields.map(f=>[f.collection,f.slug,f.type]).sort())})
  // Derived inventory only. HTTP, canonical tags and pagination are separate checks.
  report.urls={}
  for(const lang of ['zh','en']){
    const prefix=lang==='en'?'/en/':'/'
    const urls=[]
    const inventory={}
    for(const key of ['products','product_categories','news','news_categories']){
      const rows=sources[key].filter(r=>r.status==='published' && !r.deleted_at && r.title_zh?.trim() &&
        (lang==='zh' || allowsEnglish(key,r)))
      inventory[key]=rows.length
      for(const r of rows){
        const alias=key==='products'?paths.products:key==='product_categories'?paths.categories:null
        if(alias)urls.push(alias.find(a=>a.slug===r.slug)?.[lang] ?? prefix+(key==='products'?'drug':'products')+'/'+encodeURIComponent(r.slug)+'/')
        else if(key==='news')urls.push(prefix+(r['original_slug_'+lang]||r.slug)+'/')
        else urls.push(prefix+(lang==='en'?'latest-news':'news')+'/category/'+encodeURIComponent(r.slug)+'/')
      }
    }
    report.urls[lang]={...inventory,duplicates:urls.length-new Set(urls.map(decodeURIComponent)).size}
    fingerprints[lang+'Urls']=digest(urls)
  }
  return {report,media,fingerprints}
}

function clean(r){
  return r.integrityOK===r.databases && !r.foreignKeyViolations &&
    names.every(n=>r.collections[n].published===expected[n] && r.collections[n].rows===expected[n] && !r.collections[n].trash) &&
    r.pendingStory && r.knownProductChineseOnly && !r.invalidPointers && r.draftPointers===1 &&
    !r.invalidMediaLinks && !r.missingTopic && !r.liveTopicMismatches && !r.liveFieldMismatches &&
    r.uniqueCodes===176 && !r.scheduled && !r.unknownRelations && Object.keys(r.references).length===4 &&
    Object.values(r.references).every(v=>!v.missingSnapshot && !v.differentSet && !v.differentOrder && !v.orphans) &&
    r.media.matched>0 && ['records','ready','objects','blobs','storageKeyCount'].every(k=>r.media[k]===r.media.matched) &&
    r.urls.en.products===175 && r.urls.zh.products===176 && !r.urls.en.duplicates && !r.urls.zh.duplicates
}
const real=inspect(resolve(root,'interactive'),raw)
const preparedFiles=manifest(prepared)
assert.equal(digest(preparedFiles),record.prepared.copy)
const fixture=inspect(test,preparedFiles)
const different=Object.keys(real.fingerprints).filter(k=>real.fingerprints[k]!==fixture.fingerprints[k])
const result={startedUTC,endedUTC:new Date().toISOString(),tag,
  checks:{interactive:clean(real.report),prepared:clean(fixture.report)},
  interactive:real.report,prepared:fixture.report,compared:Object.keys(real.fingerprints),different,
  limits:['Offline copy only. No source lock or point-in-time guarantee. SQLite may refresh copied SHM files.',
    'URLs are inferred for product, category and news entries. No HTTP checks.',
    'Media link scan covers structured local storage keys and provider IDs in rows and current drafts. No arbitrary embedded URIs.',
    'Compared tables exclude accounts, sessions, operational state and other unlisted data.']}
console.log(JSON.stringify(result,null,2))
if(!process.argv.includes('--dry-run'))fs.writeFileSync(evidence+'-restore.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'})
if(!result.checks.interactive || !result.checks.prepared)process.exitCode=1

