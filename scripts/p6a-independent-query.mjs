// Independent query-plan experiment. Only schema text for ec_products and its
// own indexes from one of this tester's blank status fixtures is reused.
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readdirSync,copyFileSync,readFileSync} from 'node:fs'
import {join,basename} from 'node:path'
import assert from 'node:assert/strict'
import {path,save,bytes,dig,json} from './p6a-independent-pack.mjs'
const [id,run]=process.argv.slice(2)
assert(/^p6a-[A-Za-z0-9]{6}$/.test(id)&&/^boot-[A-Za-z0-9]{6}$/.test(run))
const fixture=json('evidence/6a/independent',run+'-'+id+'.json')
assert(fixture.complete&&fixture.localOnly&&fixture.pack.id===id&&fixture.runs.find(r=>r.key==='status').steps[1].counts.tables===82)
const old=path('.local/p6a-independent',run,'status/d1/miniflare-D1DatabaseObject')
const dir=mkdtempSync(join(path('.local/p6a-independent'),'lookup-'))
const files=readdirSync(old).filter(f=>/^[a-f0-9]{64}\.sqlite$/.test(f))
assert.equal(files.length,1)
const file=join(dir,'schema.sqlite')
for(const ext of ['','-wal'])copyFileSync(join(old,files[0]+ext),file+ext)
const copy=new DatabaseSync(file)
const schema=copy.prepare("SELECT sql FROM sqlite_schema WHERE tbl_name='ec_products' AND type IN ('index','table') AND sql IS NOT NULL ORDER BY type DESC, rowid").all().map(r=>r.sql)
copy.close()
const source=bytes('.local',id,'chia-lin-5-astro/src/site/catalogue.ts')
const sql=source.toString().match(/DB\.prepare\(\x60(SELECT e\.id,translation_group AS translationGroup,rank,slug,status,[\s\S]*?FROM ec_products e[\s\S]*?)\x60\+where\)/)?.[1]?.replace('$'+'{extra}','')
assert(sql?.includes("e.deleted_at IS NULL AND e.status='published' AND e.locale='zh-TW'"))
assert(source.toString().includes(' AND (code IS NOT NULL)=1 AND code IN ('))
const startup=['cms/start.sql','src/images/access.sql'].flatMap(name=>bytes(name).toString().replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(s=>s.startsWith('CREATE')&&s.includes('ON ec_products')))
assert.equal(startup.length,2)
const result={id,run,node:process.version,source:dig(readFileSync(import.meta.filename)),queryFile:dig(source),start:new Date(),
  scope:'Isolated Miniflare query only, native table/index definitions plus the two product indexes. Synthetic codes. No CMS identity, drafts, triggers, real catalogues or remote meters.',
  schemaCount:schema.length,indexCount:schema.length-1+startup.length,setupHash:dig(JSON.stringify([...schema,...startup])),
  before:[],after:[],network:0,complete:false}
const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:4882,cf:false,telemetry:{enabled:false},resourcePersistencePath:join(dir,'trial'),
  workers:[{name:'test',modules:true,script:"export default {fetch(){return new Response(null,{status:403})}}",
    compatibilityDate:'2026-12-22',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'sample'},outboundService:()=>{result.network++;return new Response(null,{status:403})}}]}))
try{
  const db=await mf.getD1Database('DB','test')
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name='ec_products'").first('n'),0)
  // The product table names this parent in two nullable foreign keys. Retain their constraint.
  await db.batch(['CREATE TABLE revisions(id TEXT PRIMARY KEY)',...schema,...startup].map(s=>db.prepare(s)))
  await db.prepare("WITH RECURSIVE samples(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM samples WHERE n<175) INSERT INTO ec_products(id,slug,code,rank,locale,status,translation_group,title_zh,english_enabled) SELECT 'row-'||n,'sample-'||n,printf('TRIAL-%03d',n),n*10,'zh-TW','published','row-'||n,'試用 '||n,1 FROM samples").run()
  const measure=async group=>{
    for(const amount of [1,10,50,0]){
      const keys=amount?Array.from({length:amount},(_,i)=>'TRIAL-'+String(i+1).padStart(3,'0')):['TRIAL-999']
      const statement=sql+' AND (code IS NOT NULL)=1 AND code IN ('+keys.map(()=>'?').join(',')+')'
      const q=await db.prepare(statement).bind(...keys).all()
      assert.equal(q.results.length,amount)
      const p=await db.prepare('EXPLAIN QUERY PLAN '+statement).bind(...keys).all()
      group.push({expectedRows:amount,params:keys.length,resultHash:dig(JSON.stringify(q.results.sort((a,b)=>a.rank-b.rank))),read:q.meta.rows_read,written:q.meta.rows_written,
        plan:p.results.map(r=>r.detail.replace(/idx_cf_[a-z0-9]+/gi,'field_index'))})
    }
  }
  await measure(result.before)
  const optimized=await db.prepare('PRAGMA optimize').all()
  result.optimize={read:optimized.meta.rows_read,written:optimized.meta.rows_written,success:optimized.success}
  await measure(result.after)
  assert.deepEqual(result.before.map(r=>r.resultHash),result.after.map(r=>r.resultHash))
  assert.equal(result.network,0)
  result.complete=true
}finally{
  await mf.dispose()
  result.end=new Date()
  save(basename(dir)+'-'+id,result)
  console.log(basename(dir),result)
}
