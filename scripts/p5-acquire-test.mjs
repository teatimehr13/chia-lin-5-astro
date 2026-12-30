// The only transport here is an in-memory mock backed by an isolated stopped lab.
import {acquire,target} from './p5-acquire.mjs'
import {makeFour} from './four-lab.mjs'
import {databaseFile} from './d1-install.mjs'
import {openBundle} from './p5-backup.mjs'
import {dump,hash} from './p5-backup-data.mjs'
import {resolve} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {randomBytes,randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
const p=makeFour('acquire',4718)
const profile={account:randomBytes(16).toString('hex'),site:'chia-lin-trial-dry',db:randomUUID()}
const keys={db:'fake-d1',r2:'fake-r2'}
process.env.P5_BACKUP_KEY=randomBytes(32).toString('hex')
const base=resolve(p.dir,'.local/db',p.id,'v3/r2')
const dir=resolve(base,'miniflare-R2BucketObject')
const r2=new DatabaseSync(resolve(dir,readdirSync(dir).find(x=>/^[a-f0-9]{64}\.sqlite$/.test(x))),{readOnly:true})
const db=new DatabaseSync(databaseFile(p),{readOnly:true})
const meta=r2.prepare('SELECT * FROM _mf_objects ORDER BY key').all()
r2.close()
const report={start:new Date(),lab:p.id,mode:'offline, no network',rejected:[],ok:false}
let failure='',stats
function reset(fault=''){
  failure=fault
  stats={sql:0,lists:0,gets:0,passes:0}
}
async function service(request,init){
  const url=new URL(request)
  assert.equal(url.origin,'https://api.cloudflare.com')
  assert.equal(init.redirect,'error')
  const prefix='/client/v4/accounts/'+profile.account
  if(failure==='quota')return new Response(null,{status:429})
  if(url.pathname===prefix+'/d1/database/'+profile.db+'/query'){
    assert.equal(init.method,'POST')
    assert.equal(init.headers.Authorization,'Bearer '+keys.db)
    const {sql}=JSON.parse(init.body)
    assert.match(sql,/^SELECT /)
    assert.doesNotMatch(sql,/FROM "(?:auth_tokens|auth_challenges|_emdash_api_tokens)"/i)
    stats.sql++
    const rows=db.prepare(sql).all()
    if(sql.includes('FROM sqlite_schema')){
      stats.passes++
      if(failure==='schema')rows.pop()
    }
    if(failure==='changed'&&stats.passes===2&&sql.includes('FROM "_emdash_menu_items"')&&rows.length)rows.pop()
    return Response.json({success:true,result:[{success:true,results:rows,meta:{rows_written:0}}]})
  }
  const objects=prefix+'/r2/buckets/'+profile.site+'-media/objects'
  assert.equal(init.method,'GET')
  assert.equal(init.headers.Authorization,'Bearer '+keys.r2)
  if(url.pathname===objects){
    stats.lists++
    const offset=Number(url.searchParams.get('cursor')||'0')
    assert.equal(url.searchParams.get('per_page'),'100')
    assert.ok(!url.searchParams.has('limit'))
    const end=offset+Number(url.searchParams.get('per_page'))
    const result=meta.slice(offset,end).map(r=>({key:r.key,size:r.size,etag:r.etag,
      http_metadata:JSON.parse(r.http_metadata),custom_metadata:JSON.parse(r.custom_metadata)}))
    if(failure==='inventory')result.pop()
    if(failure==='updated'&&stats.lists===4)result[0].etag='other'
    return Response.json({success:true,result,result_info:{is_truncated:end<meta.length,cursor:String(end)}})
  }
  assert(url.pathname.startsWith(objects+'/'))
  const key=decodeURIComponent(url.pathname.slice(objects.length+1))
  const row=meta.find(o=>o.key===key)
  assert.match(row.blob_id,/^[a-f0-9]{80}$/)
  stats.gets++
  const body=readFileSync(resolve(base,'chia-lin-local-site-media-1229/blobs',row.blob_id))
  if(failure==='bytes')body[0]^=1
  return new Response(body)
}
const run=()=>acquire(profile,target(profile),service,keys)
try {
  reset()
  await assert.rejects(acquire(profile,'cloud-incorrect',service,keys),/Wrong source/)
  assert.equal(stats.sql,0)
  report.rejected.push('wrong target')
  const result=await run()
  assert.equal(result.requests,stats.sql+stats.lists+stats.gets)
  assert.equal(stats.gets,224)
  assert.equal(stats.lists,6)
  assert.equal(stats.passes,2)
  const bundle=openBundle(result.name)
  assert.equal(bundle.summary.sqlSHA256,dump(db).summary.sqlSHA256)
  report.complete={...stats,requests:result.requests,summary:result.summary,encryptedBytes:result.encryptedBytes}
  for(const [fault,reason] of Object.entries({quota:/quota/,schema:/Schema drift/,inventory:/inventory mismatch/,
    bytes:/bytes mismatch/,updated:/R2 changed/,changed:/D1 changed|FOREIGN KEY/})){
    reset(fault)
    await assert.rejects(run(),reason)
    report.rejected.push(fault)
  }
  assert.equal(hash(openBundle(result.name).summary),hash(result.summary))
  report.ok=true
} finally {
  db.close()
  delete process.env.P5_BACKUP_KEY
  report.end=new Date()
  writeFileSync('evidence/5/acquire-'+p.id+'.json',JSON.stringify(report,null,2))
  console.log(p.id,report.ok,report.complete?.requests,report.rejected)
}
