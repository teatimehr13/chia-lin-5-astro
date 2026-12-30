// Project-owned, additive DDL. The caller must have stopped the local site.
// Never target the frozen sources, another project or an online D1 binding.
import assert from 'node:assert/strict'
import { realpathSync, readdirSync, statSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { root } from './runtime.mjs'

const name='idx_cl4b_live_code'
const predicate="deleted_at IS NULL AND status='published'"
const ddl='CREATE INDEX '+name+' ON ec_products(locale, code) WHERE '+predicate

function plan(db,n) {
  const query='SELECT id, code, title_zh FROM ec_products WHERE '+predicate+
    " AND locale='zh-TW' AND (code IS NOT NULL)=1 AND code IN ("+Array(n).fill('?').join(',')+')'
  return db.prepare('EXPLAIN QUERY PLAN '+query).all(...Array(n).fill('70')).map(r=>r.detail)
}
function inspect(db) {
  const tally=table=>db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n
  return {products:tally('ec_products'),categories:tally('ec_product_categories'),news:tally('ec_news'),
    drafts:db.prepare('SELECT COUNT(*) AS n FROM ec_news WHERE draft_revision_id IS NOT NULL').get().n,
    pages:db.prepare('PRAGMA page_count').get().page_count,
    plans:Object.fromEntries([1,8,50].map(n=>[n,plan(db,n)]))}
}
function apply(dir) {
  const folder=resolve(dir,'v3/d1/miniflare-D1DatabaseObject')
  assert.equal(realpathSync.native(folder),folder)
  const candidates=readdirSync(folder).filter(n=>/^[a-f0-9]{64}\.sqlite$/.test(n)).map(n=>resolve(folder,n)).filter(file=>{
    assert.equal(realpathSync.native(file),file)
    assert.equal(statSync(file).nlink,1)
    const db=new DatabaseSync(file,{readOnly:true})
    try {
      return db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ec_news_categories'").get()
        && db.prepare('SELECT 1 FROM ec_products LIMIT 1').get()
    } finally { db.close() }
  })
  assert.equal(candidates.length,1,'Expected one migrated 4B catalogue')
  const db=new DatabaseSync(candidates[0],{timeout:0})
  try {
    db.exec('PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE;')
    const before=inspect(db)
    const current=db.prepare("SELECT sql FROM sqlite_schema WHERE type='index' AND name=?").get(name)
    if(current) assert.equal(current.sql,ddl)
    else db.exec(ddl)
    const after=inspect(db)
    for(const plan of Object.values(after.plans)) assert.ok(plan.some(row=>row.includes(name)&&row.includes('code=?')),plan.join())
    for(const key of ['products','categories','news','drafts']) assert.equal(before[key],after[key])
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    db.exec('COMMIT')
    return {created:!current,ddl,before,after,integrity:'ok'}
  } catch(e) {
    if(db.isTransaction) db.exec('ROLLBACK')
    throw e
  } finally { db.close() }
}

export async function indexFour(dir) {
  const target=resolve(dir)
  const key=relative(resolve(root,'.local'),target).split(sep).join('/')
  const interactive=key==='db/interactive'
  assert.ok(interactive||/^(full-[a-f0-9]{8}-[a-f0-9]{3})\/\.local\/db\/\1$/.test(key),'Use a stopped 4B site only')
  const port=interactive?4601:4636
  const guard=createServer().listen(port,'127.0.0.1')
  await once(guard,'listening')
  try { return apply(target) } finally { await new Promise(done=>guard.close(done)) }
}
if(import.meta.main) {
  // CLI restricted to the after preview produced by this benchmark.
  const {read,save}=await import('./perf4b-build.mjs')
  const {after}=read('builds')
  const plain=read('http-after')
  assert.ok(plain.complete && plain.build===after.build)
  assert.equal(plain.probes.quote[0].d1.read,176,'Run the unindexed preview first')
  const dir=resolve(root,'.local',after.id,'.local/db',after.id)
  const first=await indexFour(dir)
  const second=await indexFour(dir)
  assert.equal(second.created,false)
  assert.deepEqual(first.after,second.after)
  save('http-unindexed',plain)
  save('index',{at:new Date(),build:after.build,first,second})
  console.log(first)
}
