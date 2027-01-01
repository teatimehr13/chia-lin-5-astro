// EmDash 1.8.0, D1. The plugin's content API cannot inspect trashed owners
// or veto a permanent delete. These SELECTs only run on destructive REST calls.
const deny = (status, code, message) => Response.json({ success: false, error: { code, message } },
  { status, headers: { 'Cache-Control': 'no-store' } })

// The category dialog reviews a single revision before confirming deletion.
// Recheck inside the reference write lock since EmDash DELETE ignores _rev.
function staleCategory(request, item) {
  const version = request.headers?.get('X-ChiaLin-Category-Version')
  return version != null && (!Number.isSafeInteger(item.version) || version !== String(item.version))
}

async function imageUsed(db, id) {
  // Cover the catalogue's local image IDs in photo and gallery, including
  // unpublished changes and recoverable rows. Avoid loading image data.
  // The catalogue is now embedded in a site. Protect its editable artwork too.
  for(const [name,fields] of [['homepages',['slides','about_image_left','about_image_right']],['site_settings',['logo']],['news',['cover_image']]]) {
    const referenced=await db.selectFrom('ec_'+name+' as p').leftJoin('revisions as r','r.id','p.draft_revision_id')
      .select('p.id').where(eb=>eb.or(fields.flatMap(field=>['p.'+field,
        eb.fn('json_extract',['r.data',eb.val('$.'+field)])]
        .map(key=>eb(eb.fn('instr',[key,eb.val(JSON.stringify(id))]),'>',0))))).limit(1).executeTakeFirst()
    if(referenced)return referenced
  }
  // The previous schema has no icon or share columns. Inspect both active revisions.
  const artwork=await db.selectFrom('ec_site_settings as p')
    .innerJoin('revisions as r',join=>join.on(eb=>eb.or([
      eb('r.id','=',eb.ref('p.draft_revision_id')),eb('r.id','=',eb.ref('p.live_revision_id'))
    ]))).select('p.id').where(eb=>eb.or(['favicon','share_image'].map(key=>
      eb(eb.fn('instr',[eb.fn('json_extract',['r.data',eb.val('$.'+key)]),eb.val(JSON.stringify(id))]),'>',0))))
    .limit(1).executeTakeFirst()
  if(artwork)return artwork
  return db.selectFrom('ec_products as p').leftJoin('revisions as r', 'r.id', 'p.draft_revision_id')
    .select('p.id').where(eb => eb.or([
      'p.photo', 'p.gallery', eb.fn('json_extract', ['r.data', eb.val('$.photo')]),
      eb.fn('json_extract', ['r.data', eb.val('$.gallery')]),
    ].map(column => eb(eb.fn('instr', [column, eb.val(JSON.stringify(id))]), '>', 0))))
    .limit(1).executeTakeFirst()
}

// Empty on pre-migration articles means their original single term. '-' is an explicit removal.
const topic = row => {
  const legacy = typeof row?.topics === 'string' ? JSON.parse(row.topics) : row?.topics
  return row?.topic_key || legacy?.[0]?.key || '-'
}
async function topicUsed(db, slug){
  const rows=await db.selectFrom('ec_news as n').leftJoin('revisions as r','r.id','n.draft_revision_id')
    .select(['n.topic_key','n.topics','r.data as draft']).execute()
  return rows.some(n=>topic(n)===slug||(n.draft && topic(JSON.parse(n.draft))===slug))
}
async function validTopic(db,key) {
  if(!key||key==='-')return true
  return typeof key==='string' && /^[\p{L}\p{M}\p{N}_-]+$/u.test(key) &&
    await db.selectFrom('ec_news_categories').select('id').where('slug','=',key).where('status','=','published').where('deleted_at','is',null).executeTakeFirst()
}

export async function catalogGuard({ request, url, params, locals }) {
  const { method } = request
  if (!['DELETE', 'PUT', 'POST', 'PATCH'].includes(method)) return
  const { emdash, user } = locals
  const admin = user?.id && user.role === 50
  const restricted = () => deny(403, 'ADMIN_REQUIRED', '這項操作須由管理員執行。')
  try {
    const path = decodeURI(url.pathname).replace(/\/+$/, '')
    if (/^\/_emdash\/api\/menus(?:\/|$)/.test(path)&&!admin)return restricted()
    const [, collection, action] = path.match(/^\/_emdash\/api\/content\/(products|product_categories|homepages|site_settings|site_pages|news|news_categories)\/[^/]+(?:\/([^/]+))?$/) ?? []
    if (action === 'schedule') {
      if (method === 'POST') return deny(422, 'MANUAL_REVIEW_REQUIRED', '本網站採人工覆核，請由管理員確認草稿後手動發布。')
      if (method === 'DELETE' && !admin) return restricted()
    }
    // A draft can contain several editors' work. Entry author and last
    // editor alone cannot authorize discarding everyone's pending changes.
    if (method === 'POST' && action === 'discard-draft' && !admin) return restricted()
    if (method === 'POST' && ['restore','lock','duplicate'].includes(action) &&
        ['product_categories','news_categories','site_settings'].includes(collection) && !admin) return restricted()
    const invalidTopic = () => deny(409,'TOPIC_UNAVAILABLE','請先還原消息分類或重新選擇一個分類。')
    if (/^\/_emdash\/api\/content\/news_categories(?:\/|$)/.test(path)) {
      if (!admin) return restricted()
      const removing = method === 'DELETE' && (!action || action === 'permanent')
      const changing = method === 'PUT' && !action
      const unpublishing = method === 'POST' && action === 'unpublish'
      if (collection === 'news_categories' && (removing || changing || unpublishing)) {
        const result=await emdash.handleContentGetForWrite('news_categories',params.id,undefined,{includeTrashed:path.endsWith('/permanent')})
        if(!result.success)return deny(404,'NOT_FOUND','找不到消息分類。')
        const topicRow=result.data.item
        if (removing && staleCategory(request,topicRow))
          return deny(409,'CONFLICT','分類已更新，請重新核對後再刪除。')
        const key=topicRow.slug
        const next=changing?(await request.clone().json()).slug:null
        if ((removing || unpublishing || next!=null && key!==next) && await topicUsed(emdash.db,key))
          return deny(409,'TOPIC_IN_USE','文章、草稿或回收桶仍引用此分類。請先調整文章分類，再下架、刪除或變更網址。')
        if (next!=null&&next!==key&&topicRow.liveRevisionId)
          return deny(409,'TOPIC_SLUG_LOCKED','已發布的分類需保留原網址，仍可修改中英文名稱及排序。')
      }
    }
    if (/^\/_emdash\/api\/content\/news(?:\/[^/]+)?$/.test(path) && method!=='DELETE') {
      const payload=await request.clone().json()
      if(!await validTopic(emdash.db,payload?.data?.topic_key))return invalidTopic()
    }
    if ((method === 'DELETE' || method === 'PUT') && /^\/_emdash\/api\/media\/[^/]+(?:\/replace)?$/.test(path)) {
      if (!admin) return restricted()
      if ((method === 'DELETE' || path.endsWith('/replace')) && await imageUsed(emdash.db, params.id)) {
        return deny(409, 'IMAGE_IN_USE', '網站仍在使用這張圖片，請先更換引用並覆核發布。')
      }
    }
    if (method === 'DELETE' && /^\/_emdash\/api\/content\/product_categories\/[^/]+(?:\/permanent)?$/.test(path)) {
      if (!admin) return restricted()
      const result = await emdash.handleContentGetForWrite('product_categories', params.id,
        url.searchParams.get('locale') || undefined, { includeTrashed: path.endsWith('/permanent') })
      if (!result.success && result.error.code === 'NOT_FOUND') return deny(404, 'NOT_FOUND', '找不到分類。')
      if (!result.success) throw Error('Cannot confirm category')
      if (staleCategory(request,result.data.item))
        return deny(409,'CONFLICT','分類已更新，請重新核對後再刪除。')
    }
  } catch {
    return deny(503, 'REFERENCE_CHECK_FAILED', '暫時無法確認引用狀態，請稍後再試。')
  }
}
