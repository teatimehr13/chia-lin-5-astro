import {env} from 'cloudflare:workers'

// Run after obtaining the same admission slot as changes to category references.
// Reject a conflicting draft *before* EmDash promotes any staged relations.
// The unique partial index also enforces this rule at the final row write.
const refusal = (status,code,message)=>Response.json({success:false,error:{code,message}},
  {status,headers:{'Cache-Control':'private, no-store'}})
export async function codeGuard({url,request,locals}) {
  const match=decodeURI(url.pathname).match(/^\/_emdash\/api\/content\/products\/([^/]+)\/publish\/?$/)
  if (!match || request.method!=='POST' || locals.user?.role!==50) return
  try {
    const rows = await env.DB.prepare(`SELECT p.id,p.code,p.draft_revision_id, r.data
      FROM ec_products p LEFT JOIN revisions r ON r.id=p.draft_revision_id AND r.entry_id=p.id AND r.collection='products'
      WHERE (p.id=? OR p.slug=?) AND p.deleted_at IS NULL AND p.locale='zh-TW'`).bind(match[1],match[1]).all()
    if(rows.results.length!==1) return refusal(409,'PRODUCT_UNAVAILABLE','無法確認要發布的商品。')
    const item=rows.results[0]
    const draft=item.draft_revision_id ? JSON.parse(item.data) : {}
    const code = Object.hasOwn(draft,'code') ? draft.code : item.code
    if(typeof code!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(code))
      return refusal(422,'PRODUCT_CODE_INVALID','請填寫 1 到 96 碼半形英數品號。開頭以外可用連字號、底線或句點。')
    if(await env.DB.prepare(`SELECT 1 FROM ec_products WHERE status='published' AND deleted_at IS NULL
        AND lower(trim(code))=lower(?) AND id<>? LIMIT 1`).bind(code,item.id).first())
      return refusal(409,'PRODUCT_CODE_TAKEN','已有其他上架商品使用這個品號。請更正後再發布。')
  } catch {
    return refusal(503,'PRODUCT_CHECK_FAILED','品號或修訂暫時無法確認，已停止發布。')
  }
}
