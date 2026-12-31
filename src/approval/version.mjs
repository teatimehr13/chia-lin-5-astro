// EmDash 1.8.0 accepts unconditional writes for older clients. These four
// routes already compare a supplied token at write time. Require it without
// replacing it with a fresh read, even for a single selection in a bulk action.
const governed = new Set([
  'products', 'product_categories', 'news_categories', 'homepages', 'site_settings', 'site_pages', 'news'
])
const refuse = (status, code, message) => Response.json({ success: false, error: { code, message } },
  { status, headers: { 'Cache-Control': 'no-store' } })

export async function versionGuard({ request, url, params, locals }) {
  if (!['PUT', 'POST'].includes(request.method)) return
  const path = decodeURI(url.pathname).replace(/\/+$/, '')
  // The history route ignores _rev, even if a caller sends one. Viewing
  // revisions and restoring items from trash are separate operations.
  if (request.method === 'POST' && /^\/_emdash\/api\/revisions\/[^/]+\/restore$/.test(path)) {
    const revision = await locals.emdash.handleRevisionGet(params.revisionId)
    if (!revision.success || !revision.data?.item?.collection)
      return refuse(409, 'REVISION_UNAVAILABLE', '無法確認歷程所屬內容，已停止還原。')
    if (governed.has(revision.data.item.collection))
      return refuse(403, 'HISTORY_RESTORE_DISABLED', '歷程無法安全覆寫目前草稿。請比對歷程，回到最新編輯頁逐欄帶回後儲存。')
    return
  }
  const [, collection,, action] = path.match(/^\/_emdash\/api\/content\/([^/]+)\/([^/]+)(?:\/(publish|unpublish|discard-draft))?$/) ?? []
  if (!governed.has(collection) || request.method !== (action ? 'POST' : 'PUT')) return
  const body = await request.clone().json().catch(() => null)
  if (typeof body?._rev !== 'string' || !body._rev.trim())
    return refuse(428, 'REVISION_REQUIRED', collection === 'products'
      ? '缺少覆核版本。請開啟商品編輯頁確認內容後再操作。'
      : '缺少覆核版本。請開啟單筆編輯頁確認內容後再操作，捨棄請用「核對並捨棄草稿」。')
  if (Object.hasOwn(body, 'status'))
    return refuse(422, 'SEPARATE_STATUS_CHANGE', '請先儲存內容，另行確認發布或下架。')
  if (body.overrideLock)
    return refuse(403, 'TAKEOVER_REQUIRED', '請先接手編輯權並重新核對內容。')
  // A missing form extension on the admin page is a compatibility failure.
  // This hint is not a credential. Every client still needs the original
  // _rev, EmDash permissions and the database's conditional write.
  const referrer = request.headers.get('referer')
  // Browser privacy policies can trim the referrer to just the origin or
  // omit it. A missing integration must fail closed in both cases.
  const hiddenSource = request.headers.has('sec-fetch-site') &&
    (!referrer || referrer === url.origin + '/' || referrer === url.origin)
  if ((hiddenSource || referrer?.startsWith(url.origin + '/_emdash/admin/')) &&
      request.headers.get('X-ChiaLin-Editor') !== 'reviewed')
    return refuse(428, 'EDITOR_UNAVAILABLE', '編輯頁版本保護尚未就緒。請重新載入單筆編輯頁再試。')

}

export async function publicUrlGuard({ request, url, locals }) {
  if (!['PUT','POST'].includes(request.method)) return
  const [,collection,key,action]=decodeURI(url.pathname).replace(/\/+$/, '').match(/^\/_emdash\/api\/content\/([^/]+)\/([^/]+)(?:\/(publish))?$/)??[]
  if(!governed.has(collection)||request.method!==(action?'POST':'PUT'))return
  const body=await request.clone().json()
  // The native redirect is issued after the public row commits. Keep public
  // URLs stable even for a pending slug from a pre-migration draft.
  if (Object.hasOwn(body.data ?? {}, '_slug'))
    return refuse(422, 'INVALID_SLUG_FIELD', '請透過網址欄位設定新稿的網址。')
  if (Object.hasOwn(body,'slug') || action==='publish') {
    try {
      const rows=await locals.emdash.db.selectFrom('ec_'+collection+' as e')
        .leftJoin('revisions as r','r.id','e.draft_revision_id')
        .select(['e.slug','e.live_revision_id','e.published_at','r.data as draft'])
        .where(eb=>eb.or([eb('e.id','=',key),eb('e.slug','=',key)])).where('e.deleted_at','is',null)
        .limit(2).execute()
      if(rows.length!==1)throw Error('Unconfirmed path')
      const row=rows[0]
      const proposed=action==='publish'?JSON.parse(row.draft??'{}')._slug:body.slug
      if((row.live_revision_id||row.published_at!=null)&&proposed!==undefined&&proposed!==row.slug)
        return refuse(409,'PUBLIC_URL_LOCKED','已公開的網址需保留。請復原網址後再儲存。變更網址前須先安排雙語轉址。')
    } catch {
      return refuse(503,'URL_CHECK_FAILED','無法核對正式網址。請確認資料後再操作。')
    }
  }
}
