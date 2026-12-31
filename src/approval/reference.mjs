import {env} from 'cloudflare:workers'

// Public values live on the owner row. Only a pending revision may add a
// second, not-yet-public selection. No graph reads, writes or repair paths.
const fields={products:{categories:'product_categories',related:'products'},
  product_categories:{parent:'product_categories'},homepages:{featured:'products'}}
const reject=(code,message,status=409)=>Response.json({success:false,error:{code,message}},
  {status,headers:{'Cache-Control':'private, no-store'}})
const busy=()=>reject('REFERENCE_BUSY','寫入鎖尚未釋放。請勿重送。若持續出現，請管理員停寫並核對正式稿與草稿。')
const unavailable=()=>reject('REFERENCE_CHECK_FAILED','無法確認關聯狀態，已暫停操作。',503)
const uncertain=code=>reject(code,'寫入結果未確認，內容可能已發布。請勿重送，請管理員停寫並核對正式稿、草稿及寫入鎖。',500)

// Recoverable rows, unpublished owners and their drafts continue to protect
// targets. Superseded history cannot be restored over the reviewed content.
async function used(collection,id){
  const owners=Object.entries(fields).flatMap(([owner,map])=>Object.entries(map)
    .filter(([,target])=>target===collection).flatMap(([key])=>[
      `SELECT 1 FROM ec_${owner} e JOIN json_each(e.${key}) v WHERE v.value IN (SELECT g FROM target)`,
      `SELECT 1 FROM ec_${owner} e JOIN revisions r ON r.id=e.draft_revision_id
        JOIN json_each(r.data,'$.${key}') v WHERE v.value IN (SELECT g FROM target)`]))
  return env.DB.prepare(`WITH target(g) AS (
    SELECT translation_group FROM ec_${collection} WHERE id=? OR slug=?)
    ${owners.join(' UNION ALL ')} LIMIT 1`).bind(id,id).first()
}

// UNION deduplicates visited groups even if an older database contains a loop.
async function cycle(owner,parent){
  return env.DB.prepare(`WITH RECURSIVE direct(g,p) AS (
      SELECT translation_group,json_extract(parent,'$[0]') FROM ec_product_categories
      UNION SELECT e.translation_group,json_extract(r.data,'$.parent[0]')
        FROM ec_product_categories e JOIN revisions r ON r.id=e.draft_revision_id
    ), ancestors(g) AS (
      SELECT ? UNION SELECT p FROM direct JOIN ancestors a ON direct.g=a.g WHERE p IS NOT NULL
    ) SELECT 1 FROM ancestors WHERE g=? LIMIT 1`).bind(parent,owner).first()
}

// Check the stored revision under the existing write lock, never a caller's
// proposed replacement for the draft being promoted.
async function validSlides(slides){
  if(!Array.isArray(slides)||!slides.length||slides.length>5)return false
  const ids=slides.map(item=>item?.desktop?.id)
  if(ids.some(id=>typeof id!=='string'||!id))return false
  const {results}=await env.DB.prepare(`SELECT id,storage_key FROM media
    WHERE status='ready' AND mime_type IN ('image/webp','image/png','image/jpeg','image/avif','image/gif')
    AND id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all()
  return slides.every(({desktop,scene})=>{
    const media=results.find(r=>r.id===desktop.id)
    const key=desktop.meta?.storageKey||desktop.storageKey
    return ['briefing','family','consult','park','partners'].includes(scene)&&media&&
      (key ? key===media.storage_key : (desktop.url||desktop.src)==='/_emdash/api/media/file/'+media.storage_key)
  })
}

async function selection(collection,id,action,request){
  const map=fields[collection],keys=Object.keys(map)
  const publishing=action==='publish'
  const body=await request.clone().json().catch(()=>null)
  if(!body && !publishing)return
  if(Object.keys(body?.references??{}).length || body?.data?._references!==undefined || body?.data?._referencesBaseline!==undefined)
    return reject('LEGACY_REFERENCE','請重新載入表單，使用目前版本的分類與商品欄位。',422)
  if(!publishing&&!keys.some(key=>Object.hasOwn(body?.data??{},key)))return
  let data=body?.data,owner
  if(id){
    const {results}=await env.DB.prepare(`SELECT e.translation_group,e.draft_revision_id,r.data,${collection==='homepages'?'e.slides,':''}${keys.map(key=>'e.'+key).join(',')}
      FROM ec_${collection} e LEFT JOIN revisions r ON r.id=e.draft_revision_id AND r.entry_id=e.id AND r.collection=?
      WHERE (e.id=? OR e.slug=?) AND e.deleted_at IS NULL`).bind(collection,id,id).all()
    if(results.length!==1)return unavailable()
    const row=results[0]
    owner=row.translation_group
    if(publishing){
      if(row.draft_revision_id&&!row.data)return unavailable()
      const draft=JSON.parse(row.data??'{}')
      if(collection==='homepages'){
        const slides=Object.hasOwn(draft,'slides') ? draft.slides : JSON.parse(row.slides||'[]')
        const valid=await validSlides(slides)
        if(!valid)return reject('HOME_SLIDES','請保留一至五組輪播，並為每組選取有效的桌機圖。',422)
      }
      data=Object.fromEntries(keys.map(key=>[key,Object.hasOwn(draft,key)?draft[key]:JSON.parse(row[key])]))
    }
  }
  for(const [key,target] of Object.entries(map)){
    if(!Object.hasOwn(data??{},key))continue
    const ids=data[key]
    if(!Array.isArray(ids)||ids.some(value=>typeof value!=='string'||!value||value.trim()!==value)
      ||new Set(ids).size!==ids.length||key==='parent'&&ids.length>1||target===collection&&ids.includes(owner))
      return reject('INVALID_REFERENCE','選取內容格式錯誤、重複或指向本身。請重新選擇。',422)
    if(!ids.length)continue
    const hit=await env.DB.prepare(`SELECT count(*) n FROM ec_${target}
      WHERE translation_group IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL AND locale='zh-TW'`)
      .bind(JSON.stringify(ids)).first()
    if(hit.n!==ids.length)return reject('REFERENCE_UNAVAILABLE','所選的商品或分類已無法使用。請還原或重新選擇。')
    if(key==='parent'&&owner&&await cycle(owner,ids[0]))return reject('CATEGORY_CYCLE','上層分類不能指向自己的子分類。',422)
    if (key==='parent' && publishing) {
      const missing=await env.DB.prepare(`SELECT 1 WHERE
        NOT EXISTS (SELECT 1 FROM ec_product_categories WHERE translation_group=? AND status='published' AND deleted_at IS NULL)
        OR EXISTS (SELECT 1 FROM content_taxonomies a WHERE a.collection='products' AND a.taxonomy_id=?
          AND NOT EXISTS (SELECT 1 FROM content_taxonomies b WHERE b.collection='products'
            AND b.entry_id=a.entry_id AND b.taxonomy_id=?))`).bind(ids[0],owner,ids[0]).first()
      if (missing) return reject('PARENT_REQUIRED','請先發布上層分類，並為使用此分類的商品勾選新的上層。')
    }
  }
}

async function validate(collection,id,action,request,preflight){
  if (collection==='products' && action==='terms/chia_medicine') {
    const body=await request.clone().json().catch(()=>null)
    const ids=body?.termIds
    if (!Array.isArray(ids) || !Array.isArray(body.expected) || ids.some(v=>typeof v!=='string') ||
        new Set(ids).size!==ids.length)
      return reject('INVALID_TERMS','請重新載入商品並核對目前分類。',422)
    const {results}=await env.DB.prepare(`SELECT id,parent_id FROM taxonomies WHERE name='chia_medicine'
      AND id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all()
    if (results.length!==ids.length || results.some(t=>t.parent_id && !ids.includes(t.parent_id)))
      return reject('PARENT_REQUIRED','請先勾選上層分類。',422)
  }
  const removing=request.method==='DELETE'&&(!action||action==='permanent')
  if(fields[collection]&&id&&collection!=='homepages'&&(removing||action==='unpublish'&&collection==='product_categories')){
    if(await used(collection,id))return reject(collection==='products'?'PRODUCT_IN_USE':'CATEGORY_IN_USE',
      '正式內容、草稿或回收桶仍有引用，請先調整並覆核發布。')
  }
  if(fields[collection]&&['POST','PUT','PATCH'].includes(request.method)&&(!action||action==='publish')){
    const denied=await selection(collection,id,action,request)
    if(denied)return denied
  }
  return preflight()
}

async function change(sql,token){
  try{return await env.DB.prepare(sql).bind(token).run()}catch{return null}
}

export async function withReferenceGuard({url,request,locals},next,preflight){
  const path=decodeURI(url.pathname).replace(/\/+$/,'')
  const [,collection,id,action='']=path.match(/^\/_emdash\/api\/content\/(products|product_categories|homepages|news|news_categories)(?:\/([^/]+)(?:\/(.+))?)?$/)??[]
  const writing=collection&&['POST','PUT','PATCH','DELETE'].includes(request.method)&&!['lock','preview-url'].includes(action)
  const comparing=collection&&request.method==='GET'&&action==='compare'
  if(!writing&&!comparing)return await preflight()??next()
  if(!locals.user?.id)return reject('AUTH_REQUIRED','請先登入。',401)
  if(comparing){
    try{if(await env.DB.prepare('SELECT 1 FROM chia_reference_write').first())return busy()}
    catch{return unavailable()}
    return await preflight()??next()
  }

  // Existing single admission slot serializes reassignment vs removal. A hard
  // stop may leave a slot for offline review. Never expire or replay it.
  // Only a canonical entry ID can qualify for offline publication review.
  // Keep the random owner private. Never retain a slug, user or request body.
  const entry=/^[0-9A-HJKMNP-TV-Z]{26}$/i.test(id)?id:''
  const operation=request.method==='POST'&&action==='publish'?'publish':request.method
  const token=[crypto.randomUUID(),collection,operation,entry].join(':')
  const insert=await change('INSERT INTO chia_reference_write (id,token) VALUES (1,?) ON CONFLICT(id) DO NOTHING',token)
  if(!insert?.success||![0,1].includes(insert.meta?.changes))
    return reject('REFERENCE_ACQUIRE_UNKNOWN','無法核對寫入鎖，未送出內容變更。請管理員停寫並確認鎖定狀態。',503)
  if (insert.meta.changes!==1) return busy()
  let response=await validate(collection,id,action,request,preflight).catch(unavailable)
  if(!response){
    // A D1 write can commit after a timeout. Keep the slot if the native
    // handler cannot confirm its outcome. Do not infer a rollback or retry.
    try{response=await next()}catch{return uncertain('REFERENCE_WRITE_UNKNOWN')}
    if(response.status>=500||response.status===408)return uncertain('REFERENCE_WRITE_UNKNOWN')
  }
  const release=await change('DELETE FROM chia_reference_write WHERE id=1 AND token=?',token)
  if(!release?.success||release.meta?.changes!==1)return uncertain('REFERENCE_RELEASE_UNKNOWN')
  return response
}
