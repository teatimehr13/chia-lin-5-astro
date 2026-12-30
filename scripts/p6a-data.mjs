// Synthetic trial catalog only. Pure SQL generation. Never connects to a service.
// Execute ONE checked batch on a new, isolated database after setup and 7 DDL.
// No account export, credentials, external input files, destructive statements or upsert.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import seed from '../cms/seed.json' with {type:'json'}

const quote=v=>"'"+String(v).replaceAll("'","''")+"'"
const literal=v=>`json(${quote(JSON.stringify(v))})`
const names=seed.collections.map(c=>c.slug)
const fields=Object.fromEntries(seed.collections.map(c=>[c.slug,c.fields.map(f=>f.slug)]))
const counts={products:175,product_categories:43,site_settings:1,homepages:1,site_pages:1,news:6,news_categories:4}
assert.deepEqual(names,Object.keys(counts))
for(const field of Object.values(fields).flat())assert.match(field,/^[a-z][a-z0-9_]*$/)
const number='printf(\'%03d\',n)'
const stamp="'2026-01-15T00:00:00.000Z'"
const admin='(SELECT id FROM users WHERE role=50 AND disabled=0)'
const dataKinds=[...names,'menus','items']
const id=(name,index='n',type='E')=>{
  const prefix='01KEZZZZZZP6A'+type+String(dataKinds.indexOf(name)+1)
  assert.equal(prefix.length,15)
  return `printf('${prefix}%011d',${index})`
}
const ref=(name,...indexes)=>`json_array(${indexes.map(i=>id(name,i)).join(',')})`
const pattern=(type,expr='n')=>`printf('trial-${type}-%03d',${expr})`
const paragraph=text=>`json_array(json_object('_type','block','_key','trialblock','style','normal','markDefs',json_array(),
  'children',json_array(json_object('_type','span','_key','trialspan','marks',json_array(),'text',${text}))))`
const nav=[
  ['about','演練介紹','Overview'],['service','演練項目','Scenarios'],['products','測試型錄','Samples'],
  ['area','模擬站點','Test sites'],['news','演練消息','Trial notes'],['contact','聯絡測試','Contact test']
].map(([section,label_zh,label_en])=>({section,label_zh,label_en}))

// A recursive counter keeps SQL size independent of repeated catalogue strings.
// Live columns are derived from exactly the inserted revision, including ordered JSON.
function content(mediaId){
  const samplePhoto=mediaId===undefined?'NULL':`json((SELECT json_object('provider','local','id',id,
    'url','/_emdash/api/media/file/'||storage_key,'width',width,'height',height,
    'filename',filename,'meta',json_object('storageKey',storage_key)) FROM media WHERE id=${quote(mediaId)}))`
  const about="'僅供封閉演練，所有項目均為虛構。'"
  const aboutEn="'Fictional samples for a private rehearsal.'"
  return {
    products:{
      _slug:pattern('product'),code:`'TRIAL-'||${number}`,rank:'n*10',
      title_zh:`'演練樣品 '||${number}`,title_en:`'Trial sample '||${number}`,english_enabled:'1',
      description_zh:about,description_en:aboutEn,
      specification_zh:`'模擬規格 '||${number}`,specification_en:`'Mock format '||${number}`,
      categories:`json(CASE WHEN n%7=0 THEN ${ref('product_categories','(n-1)%43+1','n%43+1')}
        ELSE ${ref('product_categories','(n-1)%43+1')} END)`,
      related:`json(CASE WHEN n%5=1 THEN ${ref('products','n+2','n+1')} ELSE '[]' END)`,
      gallery:'json_array()',packs:'json_array()',photo:samplePhoto
    },
    product_categories:{
      _slug:pattern('category'),rank:'n*10',title_zh:`'測試分類 '||${number}`,title_en:`'Trial group '||${number}`,
      parent:`json(CASE WHEN n<=7 THEN '[]' WHEN n<=37 THEN ${ref('product_categories','(n-8)%7+1')}
        ELSE ${ref('product_categories','n-30')} END)`
    },
    site_settings:{
      _slug:"'global'",title_zh:"'演練目錄'",phone:"'00000000'",email:"'catalogue@example.invalid'",
      address:"'虛構地址，請勿寄送'",address_en:"'Fictional address. Do not send.'",navigation:literal(nav)
    },
    homepages:{
      _slug:"'home'",title_zh:"'演練首頁'",heading_zh:"'合成商品測試目錄'",heading_en:"'Synthetic sample catalogue'",
      summary_zh:about,summary_en:aboutEn,about_1_zh:about,about_1_en:aboutEn,
      slides:'json_array()',services:literal(['stock','nutrition','sachets','lab'].map((art,i)=>({
        art,title_zh:'測試項目 '+(i+1),title_en:'Scenario '+(i+1)
      }))),regions:literal(['北部','中部','南部'].map((region,i)=>({
        region,city_zh:'測試區 '+(i+1),city_en:'Zone '+(i+1),name_zh:'虛構站點 '+(i+1),name_en:'Mock site '+(i+1)
      }))),featured:ref('products',8,1,4,2,3,7,5,6)
    },
    site_pages:{
      _slug:"'pages'",title_zh:"'聯絡測試'",title_en:"'Contact test'",
      privacy_title_zh:"'測試資料說明'",privacy_title_en:"'Trial data notice'",
      privacy_body_zh:paragraph("'請勿在演練站輸入個人資料。'"),
      privacy_body_en:paragraph("'Do not enter personal information on this test site.'")
    },
    news:{
      _slug:pattern('news'),article_date:"printf('2026-01-%02dT00:00:00.000Z',n)",english_enabled:'1',
      title_zh:`'假消息範例 '||${number}`,title_en:`'Mock update '||${number}`,
      body_zh:paragraph(about),body_en:paragraph(aboutEn),summary_zh:about,summary_en:aboutEn,
      topics:'json_array()',topic_key:pattern('topic','(n-1)%4+1')
    },
    news_categories:{
      _slug:pattern('topic'),title_zh:`'測試主題 '||${number}`,title_en:`'Trial topic '||${number}`,rank:'n*10'
    }
  }
}

function insertPair(name,body){
  const keys=Object.keys(body).filter(k=>k!=='_slug')
  assert(keys.every(k=>fields[name].includes(k)))
  const pairs=Object.entries(body).map(([key,sql])=>quote(key)+','+sql).join(',\n')
  return [
    `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<${counts[name]})
      INSERT INTO revisions (id,collection,entry_id,author_id,created_at,data)
      SELECT ${id(name,'n','R')},${quote(name)},${id(name)},${admin},${stamp},json_object(${pairs}) FROM seq`,
    `INSERT INTO ec_${name} (id,translation_group,locale,slug,author_id,status,version,
        created_at,updated_at,published_at,live_revision_id,${keys.join(',')})
      SELECT entry_id,entry_id,'zh-TW',json_extract(data,'$._slug'),author_id,'published',2,
        created_at,created_at,created_at,id,${keys.map(key=>`json_extract(data,'$.${key}')`).join(',')}
      FROM revisions WHERE collection=${quote(name)} ORDER BY entry_id`
  ]
}
function insertMenus(){
  const menus=[],items=[]
  for(const [i,lang] of ['zh','en'].entries()){
    const menu=id('menus',i+1)
    const label=lang==='zh'?'演練選單':'Trial menu'
    menus.push(`(${menu},${menu},'zh-TW','header-${lang}',${quote(label)},${stamp},${stamp})`)
    for(const [n,entry] of nav.entries()){
      const item=id('items',i*nav.length+n+1)
      items.push(`(${item},${item},'zh-TW',${menu},${n},'custom','#${entry.section}',${quote(entry['label_'+lang])},${stamp})`)
    }
  }
  return [
    `INSERT INTO _emdash_menus(id,translation_group,locale,name,label,created_at,updated_at) VALUES ${menus.join(',')}`,
    `INSERT INTO _emdash_menu_items(id,translation_group,locale,menu_id,sort_order,type,custom_url,label,created_at) VALUES ${items.join(',')}`
  ]
}

const count=table=>`(SELECT count(*) FROM ${table})`
const noState=['chia_reference_write','chia_inquiry','chia_inquiry_limit','_emdash_entry_locks','_emdash_content_references','_emdash_relations']
const fieldsModel=seed.collections.flatMap(c=>c.fields.map(f=>[c.slug,f.slug,f.type,f.widget??'']))
assert.equal(fieldsModel.length,82)
const ddlNames=['cl_d1_product_code','cl_public_photo','chia_inquiry_limit_expires','chia_inquiry_expires']
export function preflightSql({mediaId}={}){
  if(mediaId!==undefined){
    assert.equal(typeof mediaId,'string')
    assert.match(mediaId,/^[A-Za-z0-9_-]{1,64}$/)
  }
  const empty=[...noState,...names.map(n=>'ec_'+n),'revisions','_emdash_menus','_emdash_menu_items']
  const conditions=[
    ...empty.map(t=>count(t)+'=0'),count('users')+'=1',admin+' IS NOT NULL',
    count("options WHERE name IN ('emdash:setup_complete','emdash:seed_complete') AND value='true'")+'=2',
    count('_emdash_collections')+'=7',count('_emdash_fields')+'=82',
    count(`_emdash_fields f JOIN _emdash_collections c ON c.id=f.collection_id
      JOIN json_each(${quote(JSON.stringify(fieldsModel))}) j ON c.slug=json_extract(j.value,'$[0]')
        AND f.slug=json_extract(j.value,'$[1]') AND f.type=json_extract(j.value,'$[2]')
        AND (json_extract(j.value,'$[3]')='' OR f.widget=json_extract(j.value,'$[3]'))`)+'=82',
    count(`sqlite_schema WHERE type='index' AND name IN (${ddlNames.map(quote).join(',')})`)+'=4',
    count('media')+'='+(mediaId===undefined?0:1)
  ]
  if(mediaId!==undefined)conditions.push(count(`media WHERE id=${quote(mediaId)} AND status='ready' AND width>0 AND height>0
    AND mime_type IN ('image/webp','image/png','image/jpeg','image/gif','image/avif')
    AND storage_key NOT GLOB '*[^a-zA-Z0-9_.-]*' AND storage_key GLOB '*.*'`)+'=1')
  return 'SELECT CASE WHEN '+conditions.join('\n AND ')+' THEN 1 ELSE 0 END AS ready'
}

const liveMismatch=names.map(n=>count(`ec_${n} e LEFT JOIN revisions r ON r.id=e.live_revision_id
  WHERE r.entry_id IS NOT e.id OR r.collection IS NOT '${n}' OR e.author_id IS NOT ${admin}
    OR r.author_id IS NOT e.author_id OR e.status IS NOT 'published' OR e.locale IS NOT 'zh-TW'
    OR e.draft_revision_id IS NOT NULL OR e.deleted_at IS NOT NULL OR NULLIF(e.slug,'') IS NULL
    OR (json_type(r.data,'$._slug') IS NOT NULL AND e.slug IS NOT json_extract(r.data,'$._slug'))
    OR e.translation_group IS NOT e.id OR (${fields[n].map(k=>'e.'+k).join(',')})
      IS NOT (${fields[n].map(k=>`json_extract(r.data,'$.${k}')`).join(',')})`))
const links=[
  ['products','categories','product_categories'],['products','related','products'],
  ['product_categories','parent','product_categories'],['homepages','featured','products']
]
const broken=links.map(([n,key,target])=>count(`ec_${n} e JOIN json_each(e.${key}) j
  LEFT JOIN ec_${target} t ON t.translation_group=j.value WHERE t.id IS NULL OR e.id=t.id`))
const metrics={
  ...Object.fromEntries(names.map(k=>[k,count('ec_'+k)])),revisions:count('revisions'),
  menus:count('_emdash_menus'),menu_items:count('_emdash_menu_items'),
  admins:count('users WHERE role=50 AND disabled=0'),locks:count('chia_reference_write'),
  bilingual:count("ec_products WHERE english_enabled=1 AND length(title_zh)>0 AND length(title_en)>0"),
  codes:'(SELECT count(DISTINCT lower(trim(code))) FROM ec_products)',
  media:count('media'),photos:count(`ec_products e JOIN media m ON json_extract(e.photo,'$.id')=m.id
    AND json_extract(e.photo,'$.meta.storageKey')=m.storage_key AND m.status='ready'`),
  mismatches:liveMismatch.join('+'),broken_links:broken.join('+')+'+'+
    count('ec_news e LEFT JOIN ec_news_categories t ON t.slug=e.topic_key WHERE t.id IS NULL'),
  selections:links.map(([n,key])=>count(`ec_${n} e JOIN json_each(e.${key}) j`)).join('+')
}
export const verifySql='SELECT '+Object.entries(metrics).map(([key,expr])=>expr+' AS '+key).join(',\n')
export const expectedTotals=({mediaId}={})=>({
  ...counts,revisions:231,menus:2,menu_items:12,admins:1,locks:0,bilingual:175,codes:175,
  media:mediaId===undefined?0:1,photos:mediaId===undefined?0:175,mismatches:0,broken_links:0,selections:314
})

// A false condition must *throw* inside the batch, not merely return zero.
// SQLite CASE evaluates only the selected expression. Malformed JSON aborts D1.
const guard=(condition,stage)=>`SELECT CASE WHEN ${condition} THEN 1 ELSE json('P6A_${stage}_REFUSED') END AS checked`
export function seedPlan(options={}){
  assert(options&&Object.keys(options).every(k=>k==='mediaId'))
  const preflight=preflightSql(options)
  const rows=content(options.mediaId)
  const totals=expectedTotals(options)
  const after=`(${Object.keys(totals).join(',')}) IS (${Object.values(totals).join(',')})`
  const plan=[
    guard('('+preflight+')=1','EMPTY'),
    ...['product_categories','products','site_settings','homepages','site_pages','news_categories','news']
      .flatMap(n=>insertPair(n,rows[n])),...insertMenus(),
    guard(`(SELECT ${after} FROM (${verifySql}))=1`,'TOTALS')
  ]
  assert(plan.every(q=>!q.includes(';')&&Buffer.byteLength(q+';')<100000))
  assert(Buffer.byteLength(JSON.stringify({batch:plan.map(sql=>({sql}))}))<90000)
  return plan
}

if(import.meta.main){
  assert.equal(process.argv.length,2)
  const plan=seedPlan()
  console.log(JSON.stringify({mode:'offline plan only',statements:plan.length,
    bytes:Buffer.byteLength(plan.join(';\n')),maxStatement:Math.max(...plan.map(q=>Buffer.byteLength(q))),
    sha256:createHash('sha256').update(JSON.stringify(plan)).digest('hex'),expected:expectedTotals()},null,2))
}
