import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {sourceSql,readbackSql,blankSql,snapshot,restorePlan,mergeBatch,contentBatch} from './p6a-dr-model.mjs'
import {seedPlan} from './p6a-data.mjs'
import seed from '../cms/seed.json' with {type:'json'}
const db=new DatabaseSync(':memory:'),target=new DatabaseSync(':memory:')
try{
  db.exec('CREATE TABLE revisions(id,collection,entry_id,author_id,created_at,data)')
  db.exec('CREATE TABLE _emdash_menus(id,translation_group,locale,name,label,created_at,updated_at)')
  db.exec('CREATE TABLE _emdash_menu_items(id,translation_group,locale,menu_id,sort_order,type,custom_url,label,created_at)')
  for(const c of seed.collections)db.exec('CREATE TABLE ec_'+c.slug+
    '(id,translation_group,locale,slug,author_id,status,version,created_at,updated_at,published_at,live_revision_id,deleted_at,draft_revision_id,'+
    c.fields.map(f=>f.slug).join(',')+')')
  for(const q of seedPlan().slice(1,-1))db.prepare(q.replace('(SELECT id FROM users WHERE role=50 AND disabled=0)','NULL')).run()
  const read=()=>db.prepare(sourceSql).all()
  const rows=read()
  console.log(rows.length,createHash('sha256').update(JSON.stringify(rows)).digest('hex'))
  const archive=snapshot(rows)
  assert.deepEqual(snapshot(mergeBatch(contentBatch.map(sql=>db.prepare(sql).all()))),archive)
  db.exec("INSERT INTO ec_products (id,status,title_zh) VALUES ('outside','draft','not part of snapshot')")
  db.exec("INSERT INTO revisions(id,collection,entry_id,data) VALUES ('extra','products','outside','private')")
  assert.deepEqual(snapshot(read()),archive)
  assert.equal(target.prepare(blankSql).get().ready,1)
  const plan=restorePlan(JSON.parse(JSON.stringify(archive)),true)
  target.exec('PRAGMA foreign_keys=ON')
  for(const q of plan)target.prepare(q).run()
  assert.equal(target.prepare(blankSql).get().ready,0)
  assert.deepEqual(snapshot(target.prepare(readbackSql).all()),archive)
  assert.deepEqual(snapshot(mergeBatch(contentBatch.map(sql=>target.prepare(sql).all()))),archive)
  assert.equal(target.prepare('PRAGMA foreign_key_check').all().length,0)
  assert.throws(()=>target.prepare(plan[0]).run(),/malformed JSON/)
  db.exec("UPDATE ec_products SET title_zh='unexpected' WHERE code='TRIAL-001'")
  assert.equal(read().length,244)
  assert.throws(()=>snapshot(read()))
  db.exec("UPDATE revisions SET data='invalid' WHERE collection='news'")
  assert.throws(()=>snapshot(read()))
  const bad=structuredClone(archive)
  bad.rows[0].payload='unexpected'
  assert.throws(()=>restorePlan(bad))
  assert.throws(()=>restorePlan({...archive,sha256:'bad'}))
  assert.throws(()=>snapshot([{...rows[0],extra:'x'},...rows.slice(1)]))
  console.log('OK',JSON.stringify({sourceBytes:Buffer.byteLength(sourceSql),statements:plan.length,
    maxBytes:Math.max(...plan.map(q=>Buffer.byteLength(q))),batchBytes:Buffer.byteLength(JSON.stringify({batch:plan.map(sql=>({sql}))})),totals:archive.totals}))
}finally{db.close();target.close()}
