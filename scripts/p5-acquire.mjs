// Read-only account adapter for a FROZEN site. No remote DB creation, SQL
// writes, imports, key changes, KV, deployment or deletion. CLI defaults to plan.
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {validateSchema,dump,hash,sha} from './p5-backup-data.mjs'
import {packSnapshot,release} from './p5-backup.mjs'

const schemaSQL="SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*' ORDER BY name"
const skipped=new Set(('auth_tokens auth_challenges allowed_domains oauth_accounts _emdash_api_tokens '+
  '_emdash_oauth_tokens _emdash_authorization_codes _emdash_device_codes _emdash_oauth_clients '+
  '_emdash_rate_limits _emdash_404_log').split(' '))
const ident=name=>{assert.match(name,/^[A-Za-z_]\w*$/);return '"'+name+'"'}
const encoded=c=>"CASE typeof("+c+") WHEN 'text' THEN 's'||"+c+" WHEN 'integer' THEN 'i'||"+c+
  " WHEN 'real' THEN 'r'||printf('%!.17g',"+c+") WHEN 'blob' THEN 'b'||hex("+c+") END"
const decode=v=>{
  if(v===null)return null
  assert.equal(typeof v,'string')
  const x=v.slice(1)
  if(v[0]==='s')return x
  if(v[0]==='i'&&/^-?\d+$/.test(x))return BigInt(x)
  if(v[0]==='r'&&x&&Number.isFinite(Number(x)))return Number(x)
  if(v[0]==='b'&&/^(?:[0-9A-F]{2})*$/.test(x))return Buffer.from(x,'hex')
  throw Error('Invalid D1 field')
}

// Only previously audited schema profiles may create the in-memory tables.
// Never interpolate a row value. Trigger creation follows loading the rows.
async function readDB(query) {
  const entries=await query(schemaSQL)
  const collections=await query('SELECT id,slug FROM _emdash_collections')
  const fields=await query('SELECT id FROM _emdash_fields')
  validateSchema(entries,collections,fields)
  const db=new DatabaseSync(':memory:')
  try {
    db.exec('PRAGMA foreign_keys=ON;BEGIN;PRAGMA defer_foreign_keys=ON')
    for(const type of ['table','index'])for(const item of entries.filter(x=>x.type===type))
      db.prepare(item.sql).run()
    for(const {name} of entries.filter(r=>r.type==='table'&&!skipped.has(r.name))){
      const table=ident(name)
      const columns=db.prepare('PRAGMA table_info('+table+')').all().map(c=>ident(c.name))
      const fields=columns.map((c,i)=>(name==='users'&&c==='"data"'?'NULL':encoded(c))+' AS v'+i)
      const stmt=db.prepare('INSERT INTO '+table+'(rowid,'+columns.join(',')+') VALUES(?'+',?'.repeat(columns.length)+')')
      let last
      for(;;){
        const rows=await query('SELECT CAST(rowid AS TEXT) AS rid,'+fields.join(',')+' FROM '+table+
          (last===undefined?'':' WHERE rowid>'+last)+' ORDER BY rowid LIMIT 50')
        assert(rows.length<=50)
        for(const r of rows){
          assert.match(r.rid,/^-?\d+$/)
          const rid=BigInt(r.rid)
          assert(last===undefined||rid>last)
          stmt.run(rid,...columns.map((_,i)=>decode(r['v'+i])))
          last=rid
        }
        if(rows.length<50)break
      }
    }
    for(const item of entries.filter(x=>x.type==='trigger'))db.prepare(item.sql).run()
    db.exec('COMMIT')
    return dump(db)
  } finally {db.close()}
}

export function target({account,site,db}) {
  assert.match(account,/^[a-f0-9]{32}$/)
  assert.match(db,/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
  assert.match(site,/^chia-lin-(trial|prod)-[a-z0-9]{3,12}$/)
  return 'cloud-'+hash([account,db,site]).slice(0,12)
}
export async function acquire(profile,confirmed,transport,keys,keep=7) {
  const source=target(profile),version=release()
  assert.equal(confirmed,source,'Wrong source')
  assert.match(process.env.P5_BACKUP_KEY??'',/^[a-f0-9]{64}$/)
  assert(keys.db&&keys.r2)
  const base='https://api.cloudflare.com/client/v4/accounts/'+profile.account
  const bucket='/r2/buckets/'+profile.site+'-media/objects'
  let requests=0,bytes=0
  async function call(path,sql,raw=false) {
    assert(++requests<=900,'Review API and account budgets for larger sites')
    const response=await transport(base+path,{method:sql?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(30000),
      headers:{Authorization:'Bearer '+(sql?keys.db:keys.r2),...(sql?{'Content-Type':'application/json'}:{})},
      body:sql?JSON.stringify({sql}):undefined})
    assert.equal(response.status,200,'Check scope or quota before retrying')
    if(raw)return Buffer.from(await response.arrayBuffer())
    const body=await response.json()
    assert(body.success&&Array.isArray(body.result))
    return body
  }
  async function query(sql) {
    assert(/^SELECT /.test(sql)&&!sql.includes(';')&&Buffer.byteLength(sql)<100000)
    const {result}=await call('/d1/database/'+profile.db+'/query',sql)
    assert(result.length===1&&result[0].success&&Array.isArray(result[0].results)&&!result[0].meta?.rows_written)
    return result[0].results
  }
  async function list(){
    let cursor
    const index=new Map()
    do{
      const {result,result_info:info}=await call(bucket+'?per_page=100'+(cursor?'&cursor='+encodeURIComponent(cursor):''))
      assert.equal(typeof info?.is_truncated,'boolean')
      for(const o of result){
        assert(o.key&&o.etag&&!index.has(o.key)&&Number.isSafeInteger(o.size))
        assert(o.http_metadata?.contentType&&o.custom_metadata&&Object.keys(o.custom_metadata).length===0)
        index.set(o.key,{size:o.size,etag:o.etag,metadata:o.http_metadata})
      }
      cursor=info.is_truncated?info.cursor:null
      if(info.is_truncated)assert(cursor&&result.length)
    }while(cursor)
    return index
  }
  const data=await readDB(query),index=await list()
  assert.equal(index.size,data.media.length,'R2 inventory mismatch')
  const objects=[]
  for(const row of data.media){
    const key=row.storage_key,item=index.get(key)
    assert(item&&row.size===item.size&&row.mime_type===item.metadata.contentType)
    assert(!key.split('/').some(s=>!s||s==='.'||s==='..'))
    bytes+=row.size
    assert(row.size<=10*1024**2&&bytes<=64*1024**2,'Enlarge limits only after a memory and restore test')
    const body=await call(bucket+'/'+encodeURIComponent(key),null,true)
    assert(body.length===row.size&&'sha1:'+sha(body,'sha1')===row.content_hash,'R2 bytes mismatch')
    objects.push({key,size:row.size,httpMetadata:item.metadata,customMetadata:{},sha256:sha(body),body:body.toString('base64')})
  }
  assert.deepEqual(await list(),index,'R2 changed')
  assert.deepEqual((await readDB(query)).summary,data.summary,'D1 changed')
  assert.equal(release(),version)
  // This filename selects the pinned local Astro simulator only, never the cloud ID.
  const name='53d90fee87478b5ee4cf4ca30c82f36e7c73408770d144f63418920485547a50.sqlite'
  return {...packSnapshot(source,name,data.statements,objects,version,keep),requests}
}
if(import.meta.main){
  try{
    const profile=JSON.parse(readFileSync(new URL('../.local/cloud-profile.json',import.meta.url)))
    const [flag,confirmed,...rest]=process.argv.slice(2)
    if(!flag)console.log({source:target(profile),version:release(),mode:'offline plan'})
    else {
      assert(flag==='--read-frozen'&&rest.length===0&&profile.ingress==='protected'&&profile.transport==='off'&&profile.phase==='private')
      const keys={db:process.env.P5_D1_READ,r2:process.env.P5_R2_READ}
      const result=await acquire(profile,confirmed,async(url,init)=>{await wait(320);return fetch(url,init)},keys)
      console.log({name:result.name,sha256:result.sha256,requests:result.requests})
    }
  }catch{
    console.error('Acquisition stopped. Verify target, write freeze, credentials, schema, media, quota and local vault. Do not rotate manually.')
    process.exitCode=1
  }
}
