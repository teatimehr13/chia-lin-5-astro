// Pure, offline SQL builder. Only the reviewed no-photo P6A fixture is accepted.
// Caller must pin separate authorized source/target IDs and compare both reads.
// These ten content projections deliberately omit identities and infrastructure.
// They are NOT a working EmDash installation or a substitute for disaster recovery.
import {createHash} from 'node:crypto'
import {seedPlan,expectedTotals} from './p6a-data.mjs'
import seed from '../cms/seed.json' with {type:'json'}

const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
function check(ok){if(!ok)throw Error('Unexpected synthetic DR content or model')}
const quote=v=>"'"+String(v).replaceAll("'","''")+"'"
const stamp="'2026-01-15T00:00:00.000Z'"
const format='p6a-trial-content-v1'
const fingerprint='4017229dda877f13ccc4a25a5dbeba01067e4afcbf5a0533230379e7672c6048'
const plan=seedPlan()
check(digest(plan)==='08930a53a8f5a503abaa70eaeaf18ccd93c6dd2118371ce7e847f137e6e21875')
const names=seed.collections.map(c=>c.slug)
const fields=Object.fromEntries(seed.collections.map(c=>[c.slug,c.fields.map(f=>f.slug)]))
const tables=['revisions',...names.map(k=>'ec_'+k),'_emdash_menus','_emdash_menu_items']
const menuColumns={
  menus:'id,translation_group,locale,name,label,created_at,updated_at',
  menu_items:'id,translation_group,locale,menu_id,sort_order,type,custom_url,label,created_at'
}
const totals=Object.fromEntries([...names,'revisions','menus','menu_items','selections'].map(k=>[k,expectedTotals()[k]]))
const rowCount=totals.revisions+totals.menus+totals.menu_items
const refs={products:['categories','related'],product_categories:['parent'],homepages:['featured']}
const get=(k,col='data')=>'json_extract('+col+",'$."+k+"')"

// Derive the synthetic allowlist from the pinned generator. No account subquery
// survives into either query. Match the raw revision AND each live field in D1
// before returning data, even if a trial editor has created additional drafts.
function contentRead(name){
  const sql=plan.find(q=>q.includes('INSERT INTO revisions')&&q.includes(",'"+name+"',printf("))
  const m=sql?.match(/^(WITH RECURSIVE seq\(n\) AS [^\n]+)\s+INSERT INTO revisions [^\n]+\s+SELECT (.+?),\(SELECT id FROM users WHERE role=50 AND disabled=0\),('[^']+'),(json_object\([\s\S]+\)) FROM seq$/)
  check(m&&m[3]===stamp)
  const columns=fields[name]
  return "SELECT r.collection AS kind,e.id AS id,r.id AS revision,e.slug AS slug,r.data AS payload "+
    'FROM ('+m[1]+', expected(revision,kind,id,payload) AS (SELECT '+m[2]+','+m[4]+' FROM seq) '+
    'SELECT revision,kind,id,payload FROM expected) s JOIN ec_'+name+' e ON e.id=s.id '+
    'JOIN revisions r ON r.id=s.revision AND r.collection=s.kind AND r.entry_id=s.id '+
    "WHERE r.data=s.payload COLLATE BINARY AND e.live_revision_id=r.id AND e.translation_group=s.id "+
    "AND e.locale='zh-TW' AND e.status='published' AND e.deleted_at IS NULL AND e.version=2 AND e.slug="+get('_slug','r.data')+
    ' AND ('+columns.map(k=>'e.'+k).join(',')+') IS ('+columns.map(k=>get(k,'r.data')).join(',')+')'
}
function menuRead(name,index){
  const table='_emdash_'+name,cols=menuColumns[name].split(',')
  const prefix='INSERT INTO '+table+'('+menuColumns[name]+') VALUES '
  check(plan.at(index).startsWith(prefix))
  const values=plan.at(index).slice(prefix.length)
  return 'SELECT '+quote(name)+' AS kind,m.id AS id,NULL AS revision,NULL AS slug,json_object('+
    cols.map(k=>quote(k)+',m.'+k).join(',')+') AS payload FROM '+table+' m JOIN '+
    '(WITH expected('+menuColumns[name]+') AS (VALUES '+values+') SELECT '+menuColumns[name]+
    ' FROM expected) s ON '+cols.map(k=>'m.'+k+' IS s.'+k).join(' AND ')
}
export const sourceSql=[...names.map(contentRead),menuRead('menus',-3),menuRead('menu_items',-2)]
  .join('\nUNION ALL\n')+' ORDER BY kind,id'
check(!/\b(?:users|credentials|author_id|insert|update|delete|drop|auth_tokens|chia_inquiry|media)\b|;/i.test(sourceSql.replaceAll("Mock update ","")))
export const blankSql="SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM sqlite_schema WHERE name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*') THEN 1 ELSE 0 END AS ready"
export const readbackSql=sourceSql
// Cloudflare D1 enforces a lower compound-select limit than desktop SQLite.
// Use nine individually ordered selects in one transactional batch.
export const contentBatch=sourceSql.replace(/ ORDER BY kind,id$/,'').split('\nUNION ALL\n')
  .map(stmt=>stmt+' ORDER BY kind,id')
check(contentBatch.length===9)
export function mergeBatch(parts){
  check(parts.length===9&&parts.every(Array.isArray))
  return parts.flat().sort((a,b)=>a.kind<b.kind?-1:a.kind>b.kind?1:a.id<b.id?-1:a.id>b.id?1:0)
}
const fits=q=>typeof q==='string'&&Buffer.byteLength(q+';')<100000&&!q.includes(';')
check(fits(sourceSql))

export function snapshot(input){
  check(Array.isArray(input)&&input.length===rowCount)
  const rows=input.map(r=>{
    check(r&&Object.keys(r).sort().join(',')==='id,kind,payload,revision,slug')
    const {kind,id,revision,slug,payload}=r
    check([kind,id,payload].every(x=>typeof x==='string')&&
      (typeof revision==='string'||revision===null)&&(typeof slug==='string'||slug===null))
    return {kind,id,revision,slug,payload}
  })
  const sha256=digest(rows)
  check(sha256===fingerprint)
  const actual={...Object.fromEntries(Object.keys(totals).map(k=>[k,0]))}
  for(const row of rows){
    actual[row.kind]++
    if(row.revision!==null)actual.revisions++
    for(const key of refs[row.kind]??[])actual.selections+=JSON.parse(row.payload)[key].length
  }
  check(digest(actual)===digest(totals))
  return {format,sha256,totals:actual,rows}
}
const guard=expr=>"SELECT CASE WHEN ("+expr+") THEN 1 ELSE json('P6A_DR_REFUSED') END AS checked"
export function restorePlan(archive,separate=false){
  const {rows,sha256}=snapshot(archive?.rows)
  check(archive.format===format&&archive.sha256===sha256&&digest(archive.totals)===digest(totals))
  const commands=[guard(blankSql),
    'CREATE TABLE revisions(id TEXT PRIMARY KEY,collection TEXT NOT NULL,entry_id TEXT UNIQUE NOT NULL,created_at TEXT NOT NULL,data TEXT NOT NULL CHECK(json_valid(data)))']
  const revisions=rows.filter(r=>r.revision!==null)
  for(let i=0;i<revisions.length;i+=40){
    commands.push('INSERT INTO revisions(id,collection,entry_id,created_at,data) VALUES '+
      revisions.slice(i,i+40).map(r=>'('+[quote(r.revision),quote(r.kind),quote(r.id),stamp,quote(r.payload)].join(',')+')').join(','))
  }
  for(const name of names){
    const cols=fields[name],table='ec_'+name
    commands.push('CREATE TABLE '+table+'(id TEXT PRIMARY KEY,translation_group TEXT UNIQUE,locale TEXT,slug TEXT UNIQUE,status TEXT,version INTEGER,'+
      'created_at TEXT,updated_at TEXT,published_at TEXT,deleted_at TEXT,draft_revision_id TEXT,live_revision_id TEXT UNIQUE REFERENCES revisions(id),'+cols.join(',')+')')
    commands.push('INSERT INTO '+table+'(id,translation_group,locale,slug,status,version,created_at,updated_at,published_at,live_revision_id,'+cols.join(',')+
      ") SELECT entry_id,entry_id,'zh-TW',"+get('_slug')+",'published',2,created_at,created_at,created_at,id,"+
      cols.map(k=>get(k)).join(',')+' FROM revisions WHERE collection='+quote(name)+' ORDER BY entry_id')
  }
  for(const [name,columns] of Object.entries(menuColumns)){
    const table='_emdash_'+name,cols=columns.split(',')
    commands.push('CREATE TABLE '+table+'('+cols.map(k=>k==='id'?'id TEXT PRIMARY KEY':
      k==='sort_order'?'sort_order INTEGER':k==='menu_id'?'menu_id TEXT REFERENCES _emdash_menus(id)':k+' TEXT').join(',')+')')
    commands.push('INSERT INTO '+table+'('+columns+') VALUES '+rows.filter(r=>r.kind===name).map(r=>{
      const obj=JSON.parse(r.payload)
      return '('+cols.map(k=>k==='sort_order'?obj[k]:quote(obj[k])).join(',')+')'
    }).join(','))
  }
  const counts=[totals.revisions,...names.map(k=>totals[k]),totals.menus,totals.menu_items]
  commands.push(guard(tables.map((t,i)=>'(SELECT count(*) FROM '+t+')='+counts[i]).join(' AND ')+
    ' AND ('+(separate?contentBatch.map(s=>'(SELECT count(*) FROM ('+s+'))').join('+'):'(SELECT count(*) FROM ('+readbackSql+'))')+')='+rowCount))
  check(commands.every(fits))
  return commands
}


