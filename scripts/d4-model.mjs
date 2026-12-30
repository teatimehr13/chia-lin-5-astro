// Offline, one-way conversion of a checked local 4B copy, never a live site.
// The SQLite transaction protects installation only. EmDash runs its own
// ordinary draft and publish statements with no custom transaction manager.
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {resolve,basename} from 'node:path'
import assert from 'node:assert/strict'
import {databaseFile} from './d1-install.mjs'

const fields={products:{categories:'product_categories',related:'products'},
  product_categories:{parent:'product_categories'},homepages:{featured:'products'}}
const collections=[...Object.keys(fields),'site_settings','site_pages','news','news_categories']
const widget=key=>'chia-lin-product-editor:'+key
const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex')
const descriptors=Object.entries(fields).flatMap(([owner,map])=>
  Object.entries(map).map(([key,target])=>({owner,key,target,relation:owner+'_'+key})))

function readSchema(db){
  const get=db.prepare('SELECT f.* FROM _emdash_fields f JOIN _emdash_collections c ON c.id=f.collection_id WHERE c.slug=? AND f.slug=?')
  return descriptors.map(({owner,key,target,relation})=>{
    const field=get.get(owner,key)
    assert.ok(field,owner+'.'+key+' missing')
    if(field.type==='reference'){
      const v=JSON.parse(field.validation)
      assert.equal(v.relation,relation)
      assert.equal(v.targetCollection,target)
      assert.equal(v.relationSide,'parent')
      const rel=db.prepare('SELECT * FROM _emdash_relations WHERE slug=?').get(relation)
      assert.equal(rel?.parent_collection,owner)
      assert.equal(rel?.child_collection,target)
      return {...field,relationId:rel.id,owner,key}
    }
    assert.equal(field.type,'json')
    assert.equal(field.column_type,'JSON')
    assert.equal(field.validation,null)
    assert.equal(field.widget,widget(key))
    assert.equal(field.default_value,'[]')
    return {...field,owner,key}
  })
}
function flatten(data,owner,live){
  const {_references={},_referencesBaseline={},...body}=data
  const keys=Object.keys(fields[owner])
  assert.ok([...Object.keys(_references),...Object.keys(_referencesBaseline)].every(key=>keys.includes(key)))
  for(const key of keys){
    assert.ok(!Object.hasOwn(body,key),'Field collision: '+owner+'.'+key)
    // A pending draft stages only changed fields. If its baseline differs
    // from the checked live order, do not guess how EmDash would merge it.
    if(live&&Object.hasOwn(_referencesBaseline,key))assert.deepEqual(_referencesBaseline[key],live[key],'Stale pending reference baseline')
    body[key]=Object.hasOwn(_references,key)?_references[key]:live?.[key]
  }
  return body
}
function ids(value,key){
  assert.ok(Array.isArray(value)&&value.every(id=>typeof id==='string'&&id.length>0),key+' must be an ordered ID list')
  assert.equal(new Set(value).size,value.length)
  if(key==='parent')assert.ok(value.length<=1)
  return value
}

// Normalize the two physical layouts to the same logical seven-collection
// document. Include all revision metadata, old revisions and pending drafts.
function snapshot(db,legacy){
  const owners=Object.fromEntries(collections.map(name=>[name,db.prepare('SELECT * FROM ec_'+name+' ORDER BY id').all()]))
  const revisions=db.prepare('SELECT * FROM revisions ORDER BY id').all()
  const byId=new Map(revisions.map(row=>[row.id,row]))
  const pending=new Map()
  if(legacy)for(const owner of Object.keys(fields))for(const row of owners[owner]){
    if(!row.draft_revision_id||!row.live_revision_id)continue
    pending.set(row.draft_revision_id,JSON.parse(byId.get(row.live_revision_id).data)._references)
  }
  for(const row of revisions){
    if(!Object.hasOwn(fields,row.collection))continue
    row.data=JSON.parse(row.data)
    if(legacy)row.data=flatten(row.data,row.collection,pending.get(row.id))
    assert.ok(!Object.hasOwn(row.data,'_references'))
    for(const key of Object.keys(fields[row.collection]))ids(row.data[key],key)
  }
  const edges=db.prepare('SELECT x.child_group FROM _emdash_content_references x JOIN _emdash_relations r ON x.relation_id=r.id WHERE r.slug=? AND x.parent_group=? ORDER BY x.sort_order,x.id')
  const byGroup={}
  for(const owner of Object.keys(fields)){
    const groups=owners[owner].map(row=>row.translation_group)
    byGroup[owner]=new Set(groups)
    assert.ok(groups.every(Boolean)&&groups.length===byGroup[owner].size)
  }
  const totals={}
  for(const {owner,key,target,relation} of descriptors){
    let selections=0
    for(const row of owners[owner]){
      const values=legacy?edges.all(relation,row.translation_group).map(e=>e.child_group):JSON.parse(row[key])
      row[key]=ids(values,key)
      assert.ok(values.every(id=>byGroup[target].has(id)),owner+'.'+key+' unresolved target')
      const live=byId.get(row.live_revision_id)
      if(row.status==='published'||row.live_revision_id){
        assert.ok(live?.entry_id===row.id&&live?.collection===owner,'Unexpected live revision owner')
        assert.deepEqual(values,live.data[key],row.slug+'.'+key+' revision mismatch')
      }
      if(row.draft_revision_id){
        const draft=byId.get(row.draft_revision_id)
        assert.ok(draft?.entry_id===row.id&&draft?.collection===owner,'Unexpected draft revision owner')
        assert.ok(draft.data[key].every(id=>byGroup[target].has(id)),'Unresolved draft target')
      }
      selections+=values.length
    }
    totals[key]={owners:owners[owner].length,selections}
  }
  const count=table=>db.prepare('SELECT count(*) n FROM '+table).get().n
  const ordered=Object.values(totals).reduce((sum,item)=>sum+item.selections,0)
  assert.equal(count('_emdash_content_references'),legacy?ordered:0,'Unexpected edge count')
  assert.equal(count('_emdash_relations'),legacy?descriptors.length:0,'Unexpected relation count')
  const summary={collections:Object.fromEntries(collections.map(name=>[name,owners[name].length])),
    fields:count('_emdash_fields'),ordered,totals,revisions:revisions.length,
    pending:Object.values(owners).flat().filter(row=>row.draft_revision_id).map(row=>row.slug),
    contentSHA256:hash(owners),revisionsSHA256:hash(revisions)}
  return {owners,revisions,summary}
}

function migrate(db,schema,before){
  for(const {owner,key,id,relationId} of schema){
    db.exec("ALTER TABLE ec_"+owner+" ADD COLUMN "+key+" JSON DEFAULT '[]'")
    db.prepare("UPDATE _emdash_fields SET type='json',column_type='JSON',validation=NULL,widget=?,default_value='[]' WHERE id=?").run(widget(key),id)
    const put=db.prepare('UPDATE ec_'+owner+' SET '+key+'=? WHERE id=?')
    for(const row of before.owners[owner])put.run(JSON.stringify(row[key]),row.id)
    db.prepare('DELETE FROM _emdash_content_references WHERE relation_id=?').run(relationId)
    assert.equal(db.prepare('DELETE FROM _emdash_relations WHERE id=?').run(relationId).changes,1)
  }
  const update=db.prepare('UPDATE revisions SET data=? WHERE id=?')
  for(const row of before.revisions)if(Object.hasOwn(fields,row.collection))update.run(JSON.stringify(row.data),row.id)
  assert.ok(readSchema(db).every(field=>field.type==='json'))
}

// Read-only validation for a stopped Phase 5 copy. A retained admission
// slot blocks installation but must not prevent incident diagnosis.
export function inspectCurrent(db){
  assert.ok(readSchema(db).every(field=>field.type==='json'),'Expected converted fields')
  const current=snapshot(db,false)
  const versions=new Map(current.revisions.map(r=>[r.id,r.data]))
  for(const {owner,key,target} of descriptors){
    const active=new Set(current.owners[target].filter(r=>!r.deleted_at&&r.locale==='zh-TW').map(r=>r.translation_group))
    for(const row of current.owners[owner]){
      const draft=versions.get(row.draft_revision_id)
      assert([...row[key],...(draft?.[key]??[])].every(id=>active.has(id)),'Inactive reference target')
    }
  }
  return current
}

export function installD4(project){
  assert.equal(basename(resolve(import.meta.dirname,'..')),'chia-lin-5-astro')
  const db=new DatabaseSync(databaseFile(project))
  try{
    db.exec('BEGIN EXCLUSIVE')
    assert.equal(db.prepare('SELECT count(*) n FROM chia_reference_write').get().n,0,'Previous writer needs review')
    const schema=readSchema(db)
    const legacy=schema[0].type==='reference'
    assert.ok(schema.every(field=>field.type===schema[0].type),'Incomplete conversion')
    const before=snapshot(db,legacy)
    if(legacy)migrate(db,schema,before)
    const after=snapshot(db,false)
    assert.deepEqual(after.summary,before.summary)
    const integrity=db.prepare('PRAGMA integrity_check').get().integrity_check
    assert.equal(integrity,'ok')
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
    db.exec('COMMIT')
    return {converted:legacy,before:before.summary,after:after.summary,remainingEdges:0,remainingRelations:0,integrity}
  }finally{
    if(db.isTransaction)db.exec('ROLLBACK')
    db.close()
  }
}
