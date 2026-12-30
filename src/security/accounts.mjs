import { hashToken } from '@emdash-cms/auth'
import { createKyselyAdapter } from '@emdash-cms/auth/adapters/kysely'

const reject = (status=403) => Response.json({success:false,error:{
  code:'ACCOUNT_RESTRICTED',message:'無法執行這項帳號操作。請聯絡另一位管理員。'
}},{status,headers:{'Cache-Control':'private, no-store'}})
const unavailable = user => !user || user.disabled || user.email.toLowerCase()==='dev@emdash.local'

// The upstream login routes issue an ID-only session and check disabled users
// on subsequent requests. Reject disabled accounts before issuing a session too.
// The upstream routes retain challenge, signature, expiry and single-use checks.
export async function accountGuard(route, request, locals) {
  const managing = route.match(/^admin\/users\/([^/]+)(?:\/(send-recovery))?$/)
  if (!managing && !['auth/invite','setup/admin','auth/passkey/verify','auth/magic-link/verify'].includes(route)) return
  if ((managing || route==='auth/invite') && locals.user?.role!==50) return reject()
  try {
    const body = managing?.[2] ? null : await request.clone().json().catch(()=>null)
    if (body?.email?.toLowerCase?.()==='dev@emdash.local') return reject()
    if (route==='setup/admin' || route==='auth/invite') return
    const adapter = createKyselyAdapter(locals.emdash.db)
    if (managing) {
      const account=await adapter.getUserById(managing[1])
      // A recovery recipient may not be redirected by a routine profile edit.
      if (unavailable(account) || body?.email && body.email!==account.email ||
          managing[2] && account.id===locals.user.id) return reject()
      return
    }
    if (route==='auth/passkey/verify') {
      const id=body?.credential?.id
      const credential=typeof id==='string' && await adapter.getCredentialById(id)
      if (!credential || unavailable(await adapter.getUserById(credential.userId))) return reject(401)
      return
    }
    // Only admin-initiated recovery links, including after a restore.
    const token=typeof body?.token==='string' && await adapter.getToken(hashToken(body.token),'recovery')
    const user=token?.userId && await adapter.getUserById(token.userId)
    if (unavailable(user) || token.email!==user.email) return reject(400)
  } catch { return reject(503) }
}
