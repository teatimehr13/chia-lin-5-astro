import { accountGuard } from '../security/accounts.mjs'

// This installation has one content locale, no collaboration rooms and no
// inline publishing. Keep schema/import operations offline in this profile.
const blocked = () => Response.json({success:false,error:{code:'UNREVIEWED_CHANNEL',
  message:'本站只開放單筆表單覆核。無法由這個入口變更內容或模型。'}},
  {status:403,headers:{'Cache-Control':'private, no-store'}})
// In addition to EmDash's command-specific routes, require this project's
// disposable lab configuration. A dev server must still bind to loopback.
const devLab = typeof import.meta.env === 'object' && import.meta.env.DEV &&
  import.meta.env.CHIA_DEV_LAB && import.meta.env.SITE
function labRequest(request, url) {
  if (!devLab || url.protocol !== 'http:' || !['localhost','127.0.0.1'].includes(url.hostname) ||
      url.port !== new URL(devLab).port) return false
  const site = request.headers.get('Sec-Fetch-Site')
  const origin = request.headers.get('Origin')
  return (!site || site === 'none' || site === 'same-origin') && (!origin || origin === url.origin)
}
export async function workflowGuard({request,url,locals}) {
  // A restored development store must never authorize the reserved account
  // outside a lab, even when a session is still present in the copied store.
  if (!devLab && locals?.user?.email?.toLowerCase() === 'dev@emdash.local' &&
      !/^\/_emdash\/api\/auth\/logout\/?$/.test(url.pathname)) return blocked()
  const mutation = ['POST','PUT','PATCH','DELETE'].includes(request.method)
  if (!mutation && !url.pathname.startsWith('/_emdash/')) return
  // All write paths must reach the guards with a single canonical route.
  let path
  try { path=decodeURI(url.pathname).replace(/\/$/,'') } catch {return blocked()}
  if (!path.startsWith('/_emdash/api/')) return
  if (path.includes('//') || /%2f|%5c/i.test(path) || path.endsWith('/')) return blocked()
  const route=path.slice('/_emdash/api/'.length)
  if (/^(?:dev(?:\/|$)|(?:auth|setup)\/dev-)/.test(route)) {
    if (!['auth/dev-bypass', 'setup/dev-bypass', 'dev/emails'].includes(route) ||
        !labRequest(request,url)) return blocked()
  }
  if (!mutation) return
  // Only the native, version-checked product assignments are enabled.
  if (/^content\/products\/[0-9a-zA-Z]{26}\/terms\/chia_medicine$/.test(route) &&
      request.method==='POST' && locals?.user?.id && locals.user.role===50) return
  if (/^taxonomies\/chia_medicine(?:\/|$)/.test(route)) return blocked()
  if (route==='taxonomies/bulk-tag' && request.method==='POST' && locals?.user?.id) {
    // A bulk tag operation must not bypass the product tree or version check.
    const body=await request.clone().json().catch(()=>null)
    if (typeof body?.termId==='string') {
      const term=await locals.emdash.db.selectFrom('taxonomies').select('name')
        .where('id','=',body.termId).executeTakeFirst()
      if (term?.name==='chia_medicine') return blocked()
    }
  }
  if (!devLab && /^(?:auth|setup|admin\/users)(?:\/|$)/.test(route)) {
    const refused = await accountGuard(route, request, locals)
    if (refused) return refused
  }
  if (/^(?:visual-editing|schema|relations|import|snapshot|mcp)(?:\/|$)/.test(route) ||
    /^content\/[^/]+\/[^/]+\/(?:room|translations|terms|references)(?:\/|$)/.test(route)) return blocked()
  if (/^content\/[^/]+$/.test(route) && request.method==='POST') {
    const body = await request.clone().json().catch(()=>null)
    if (body?.translationOf || body?.locale && body.locale!=='zh-TW' || Object.hasOwn(body?.data??{},'_slug')) return blocked()
  }
}
