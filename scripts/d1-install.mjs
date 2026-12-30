// Install only on a new, stopped, disposable local copy. No DDL in a request.
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, realpathSync, statSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

export function databaseFile({dir,id}) {
  assert.match(id,/^full-[0-9a-f]{8}-[0-9a-f]{3}$/)
  assert.equal(dir,resolve(import.meta.dirname,'../.local',id))
  const folder=resolve(dir,'.local/db',id,'v3/d1/miniflare-D1DatabaseObject')
  assert.equal(realpathSync.native(folder),folder)
  const matches=readdirSync(folder).filter(n=>/^[0-9a-f]{64}\.sqlite$/.test(n)).map(n=>resolve(folder,n))
    .filter(name=>{
      assert.equal(realpathSync.native(name),name)
      assert.equal(statSync(name).nlink,1)
      const db=new DatabaseSync(name,{readOnly:true})
      try {
        return db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE type='table' AND name IN ('ec_news_categories','ec_products','ec_product_categories')").get().n===3
      } finally {db.close()}
    })
  // With the schema-only seed the adapter's prerender database can also have
  // all seven tables. Ignore only an empty, unclaimed schema. Never choose
  // between two populated stores, or use a guessed filename.
  const active=matches.filter(name=>{
    if(matches.length===1)return true
    const db=new DatabaseSync(name,{readOnly:true})
    try {return ['users','media','revisions','ec_products'].some(table=>db.prepare('SELECT 1 FROM '+table+' LIMIT 1').get())}
    finally {db.close()}
  })
  assert.equal(active.length,1,'Need exactly one initialized catalogue')
  return active[0]
}

export function installD1(project) {
  const db=new DatabaseSync(databaseFile(project))
  try {
    db.exec('BEGIN EXCLUSIVE')
    db.exec(readFileSync(new URL('../cms/start.sql',import.meta.url),'utf8'))
    assert.equal(db.prepare('SELECT COUNT(*) n FROM chia_reference_write').get().n,0,'Interrupted write requires offline review')
    const live = db.prepare("SELECT code FROM ec_products WHERE status='published' AND deleted_at IS NULL").all()
    assert.ok(live.every(r=>typeof r.code==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(r.code)),
      'Existing code needs manual review before installation')
    db.exec(readFileSync(new URL('../src/images/access.sql',import.meta.url),'utf8'))
    const schema=db.prepare("SELECT sql FROM sqlite_schema WHERE name='cl_d1_product_code'").get()
    assert.equal(schema.sql,"CREATE UNIQUE INDEX cl_d1_product_code ON ec_products(lower(trim(code))) WHERE status='published' AND deleted_at IS NULL")
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    db.exec('COMMIT')
  } finally {
    if(db.isTransaction)db.exec('ROLLBACK')
    db.close()
  }
}
