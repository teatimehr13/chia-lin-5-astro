// This export policy is specific to the seven-collection EmDash 1.8 catalogue.
// Never accept arbitrary SQL, file names, a caller-supplied schema or a URL.
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { inspectCurrent } from './d4-model.mjs'

export const sha=(x,algorithm='sha256')=>createHash(algorithm).update(x).digest('hex')
export const hash=x=>sha(JSON.stringify(x))
// Pin both converted and native schema shapes. Only normalize generated names
// and the collection's own ID in its media-capture triggers, never their logic.
const schemaProfiles=new Set(['cfb3e3654df571e450c8cea807326b137a1aa4c6692b6372723f805454f90bed',
  '2de9135d22cfff1bbce9d9ed90d9953426368e128849cb0c83e827e441fc87d9'])
export function validateSchema(schema,collections,fields){
  assert.equal(collections.length,7)
  assert.equal(fields.length,82)
  const profile=hash(schema.map(({type,name,sql})=>{
    if(type==='trigger'&&/^emdash_mu_[a-f0-9]{32}_(?:ai|au|ad)$/.test(name)){
      const c=collections.find(c=>sql.includes(' ON "ec_'+c.slug+'"'))
      assert(c&&/^[0-9A-HJKMNP-TV-Z]{26}$/.test(c.id)&&sql.includes("'"+c.id+"'"))
      sql=sql.replaceAll("'"+c.id+"'","'@collection'").replace(name,'emdash_mu_'+name.slice(-2))
    }
    if(type==='index'&&/^idx_cf_[a-z0-9]{26}(_loc)?$/.test(name)){
      assert(fields.some(f=>f.id.toLowerCase()===name.slice(7,33)))
      sql=sql.replace(name,'idx_cf'+name.slice(33))
    }
    return sql
  }).sort())
  assert(schemaProfiles.has(profile),'Schema drift')
  return profile
}
const quoted=name=>{assert.match(name,/^[A-Za-z_]\w*$/);return '"'+name+'"'}
const omit=new Set(('auth_tokens auth_challenges allowed_domains oauth_accounts _emdash_api_tokens '+
  '_emdash_oauth_tokens _emdash_authorization_codes _emdash_device_codes _emdash_oauth_clients '+
  '_emdash_entry_locks _emdash_rate_limits _emdash_404_log').split(' '))
const privateTables=['users','credentials','chia_inquiry','chia_inquiry_limit','audit_logs']
const options=new Set(('byline_fields_version emdash:repair_locale_casing site:title site:timezone site:staging '+
  'emdash:seed_complete emdash:plugins:generation emdash:site_title emdash:site_tagline '+
  'emdash:site_url emdash:setup_complete _redirect_loop_ids').split(' '))
const alias=i=>'legacy-'+String(i+1).padStart(6,'0')
const authors=db=>db.prepare('SELECT id FROM users ORDER BY id').all().map(x=>x.id)
export function authorMap(db){
  return Object.fromEntries(authors(db).map((id,i)=>[id,alias(i)]))
}
function checks(db){
  const empty=sql=>assert(!db.prepare('SELECT 1 FROM '+sql+' LIMIT 1').get(),'Lock, lease or unsupported state')
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  empty('pragma_foreign_key_check')
  empty('chia_reference_write')
  empty('_emdash_migrations_lock WHERE is_locked<>0')
  empty('_emdash_entry_locks WHERE julianday(expires_at) IS NULL OR julianday(expires_at)>julianday()')
  empty("_emdash_redirect_write_lock WHERE token<>'' OR expires_at<>0")
  for(const table of ['_emdash_media_usage_work','_emdash_media_usage_activation','_emdash_media_usage_cleanup'])empty(table+' WHERE lease_token IS NOT NULL')
  empty('_emdash_media_usage WHERE cleanup_lease_token IS NOT NULL')
  empty('_plugin_state WHERE data IS NOT NULL')
  for(const t of ['_plugin_storage','_emdash_media_usage_generation_writes','_emdash_media_upload_attempts',
    '_emdash_comments','_emdash_bylines','_emdash_editorial_threads','_emdash_editorial_comments',
    '_emdash_rooms','_emdash_room_updates','_emdash_cron_tasks','_emdash_transfer_operations',
    '_emdash_transfer_staged_files','_emdash_transfer_approvals','_emdash_transfer_package_index',
    '_emdash_transfer_media_blobs','_emdash_transfer_identity_map'])empty(t)
  const {owners,revisions,summary}=inspectCurrent(db)
  const index=new Map(revisions.map(r=>[r.id,r]))
  for(const [collection,rows] of Object.entries(owners)){
    const fields=db.prepare('SELECT f.slug FROM _emdash_fields f JOIN _emdash_collections c ON c.id=f.collection_id WHERE c.slug=?').all(collection)
    for(const row of rows){
      for(const id of [row.live_revision_id,row.draft_revision_id])if(id){
        const r=index.get(id)
        assert(r?.entry_id===row.id&&r.collection===collection,'Wrong owner')
      }
      if(row.status!=='published')continue
      const live=index.get(row.live_revision_id)
      const data=typeof live.data==='string'?JSON.parse(live.data):live.data
      for(const {slug} of fields){
        const v=data[slug]??null,a=Array.isArray(row[slug])?JSON.stringify(row[slug]):row[slug]
        assert(Object.hasOwn(row,slug)&&(a===v||a===JSON.stringify(v)),'Live revision mismatch')
      }
      if('_slug' in data)assert.equal(row.slug,data._slug)
    }
  }
  return {...summary,pending:summary.pending.length}
}

// DDL and parent rows precede child rows. Triggers come last. No foreign-key
// override or transaction directives. Keep statement boundaries for D1.batch.
export function dump(db,mode='recovery',mapping){
  const all=q=>db.prepare(q).all()
  const schema=all("SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*' ORDER BY name")
  validateSchema(schema,all('SELECT id,slug FROM _emdash_collections'),all('SELECT id FROM _emdash_fields'))
  const summary=checks(db)
  const ofType=t=>schema.filter(x=>x.type===t)
  const tables=ofType('table')
  const statements=[...tables,...ofType('index')].map(r=>r.sql)
  const cross=mode==='transfer'
  const users=authors(db)
  const known=new Set(users)
  const used=new Set()
  function author(id){
    if(id===null)return null
    if(!users.length&&cross)assert.match(id,/^legacy-\d{6}$/)
    else assert(known.has(id),'Unknown author')
    const value=mapping?mapping[id]:id
    assert(value&&(!cross||/^legacy-\d{6}$/.test(value)))
    used.add(value)
    return value
  }
  if(!cross)assert(users.length&&all('SELECT id FROM users WHERE role=50 AND disabled=0').length,'No administrator')
  const ordered=new Set()
  for(const {name} of tables)if(!all('SELECT 1 FROM '+quoted(name)+' LIMIT 1').length)ordered.add(name)
  // Some filtered tables become empty after export. Canonicalise by actual
  // emitted rows in memory before sealing, not by the original table order.
  while(ordered.size<tables.length){
    const n=ordered.size
    for(const {name} of tables)if(!ordered.has(name)&&all('PRAGMA foreign_key_list('+quoted(name)+')').every(k=>ordered.has(k.table)))ordered.add(name)
    assert(ordered.size>n,'Cyclic dependency')
  }
  const count={}
  const literal=db.prepare('SELECT quote(?) AS s')
  for(const name of ordered){
    count[name]=0
    if(omit.has(name)||cross&&privateTables.includes(name))continue
    const t=quoted(name),cols=all('PRAGMA table_info('+t+')').map(c=>quoted(c.name))
    const rows=all('SELECT rowid AS __rid,* FROM '+t+' ORDER BY rowid')
    const values=all('SELECT rowid AS __rid,'+cols.map(c=>'quote('+c+') AS '+c).join(',')+' FROM '+t+' ORDER BY rowid')
    const prefix='INSERT INTO '+t+'(rowid,'+cols.join(',')+') VALUES('
    for(const [i,row] of rows.entries()){
      if(name==='options'&&(!options.has(row.name)||cross&&['emdash:site_url','emdash:setup_complete'].includes(row.name)))continue
      for(const value of Object.values(row))if(typeof value==='string')assert(!value.includes('\0'))
      const fields=values[i]
      if('author_id' in row)fields.author_id=literal.get(author(row.author_id)).s
      if(row.edited_by!=null){
        const ids=JSON.parse(row.edited_by).map(author)
        if(mapping)fields.edited_by=literal.get(JSON.stringify(ids)).s
      }
      if(name==='users')fields.data='NULL'
      statements.push(prefix+Object.values(fields).join(',')+')')
      count[name]++
    }
  }
  statements.push(...ofType('trigger').map(x=>x.sql))
  const lengths=statements.map(s=>Buffer.byteLength(s+';\n'))
  assert(lengths.every(n=>n<=100000))
  const sql=statements.join(';\n')+';\n'
  const media=all('SELECT storage_key,size,content_hash,mime_type,status FROM media ORDER BY storage_key')
  return {statements,media,summary:{...summary,authors:used.size,accounts:count.users,passkeys:count.credentials,
    tables:tables.length,indexes:ofType('index').length,triggers:ofType('trigger').length,
    rows:Object.values(count).reduce((a,b)=>a+b,0),menus:count._emdash_menus,menuItems:count._emdash_menu_items,
    statements:lengths.length,sqlBytes:Buffer.byteLength(sql),maxStatementBytes:Math.max(...lengths),sqlSHA256:sha(sql)}}
}

export function replay(statements,fn){
  const db=new DatabaseSync(':memory:')
  try{
    db.exec('PRAGMA foreign_keys=ON')
    for(const stmt of statements)db.prepare(stmt).run()
    return fn(db)
  }finally{db.close()}
}

// Only on the private, frozen destination after creating real named accounts.
// Return SQL statements for a single D1 batch, no execution or implicit merging.
export function authorUpdates(db,map){
  assert(map&&Object.getPrototypeOf(map)===Object.prototype)
  const ids=authors(db)
  const seen=new Set()
  const lookup=id=>{
    assert.match(id,/^legacy-\d{6}$/)
    assert(Object.hasOwn(map,id)&&ids.includes(map[id])&&/^[0-9A-HJKMNP-TV-Z]{26}$/.test(map[id]),'Missing account')
    seen.add(id)
    return map[id]
  }
  const queries=[]
  const names=['media','revisions',...db.prepare('SELECT slug FROM _emdash_collections').all().map(r=>'ec_'+r.slug)]
  for(const name of names){
    const t=quoted(name)
    for(const {author_id:id} of db.prepare('SELECT DISTINCT author_id FROM '+t+' WHERE author_id IS NOT NULL').all()){
      const dest=lookup(id)
      queries.push("UPDATE "+t+" SET author_id='"+dest+"' WHERE author_id='"+id+"'")
    }
  }
  for(const {rowid,edited_by} of db.prepare('SELECT rowid,edited_by FROM revisions WHERE edited_by IS NOT NULL').all()){
    const value=JSON.stringify(JSON.parse(edited_by).map(lookup))
    const previous=db.prepare('SELECT quote(?) v').get(edited_by).v
    queries.push("UPDATE revisions SET edited_by='"+value+"' WHERE rowid="+rowid+' AND edited_by='+previous)
  }
  assert(seen.size===Object.keys(map).length&&seen.size===new Set(Object.values(map)).size,'Incomplete or merged authors')
  return queries
}
