import { EmDashWorker } from '@emdash-cms/cloudflare/worker'
import { env } from 'cloudflare:workers'
import { authBoundary } from './security/auth.mjs'
import { mediaGuard } from './images/access'
import { expireReceipts } from './inquiry/submit'

function unavailable(url:URL, res?:Response) {
  const headers = new Headers({'Cache-Control':'private, no-store','Retry-After':'60','X-Robots-Tag':'noindex, nofollow'})
  for(const [key,value] of res?.headers ?? []) if (key.startsWith('x-lab-')) headers.set(key,value)
  if(url.pathname.endsWith('.json'))return Response.json({error:'catalogue_unavailable'},{status:503,headers})
  if(url.pathname.endsWith('.xml'))return new Response(null,{status:503,headers})
  const en=url.pathname.startsWith('/en/')
  const title=en?'Catalogue temporarily unavailable':'暫時無法讀取商品型錄'
  const text=en?'Please try again in one minute.':'目前無法讀取資料，請在一分鐘後重試。'
  headers.set('Content-Type','text/html; charset=utf-8')
  return new Response(`<!doctype html><html lang="${en?'en':'zh-TW'}"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
    <title>${title}</title><style>body{color:#142f32;font:17px/1.7 system-ui;margin:12vh auto;padding:2rem;max-width:38rem}a{color:#006358}h1{font-size:1.7rem}</style>
    <main><b>${en?'Chia Lin':'嘉林藥品'}</b><h1>${title}</h1><p>${text}</p>
    <a href="">${en?'Retry':'重新載入'}</a> · <a href="${en?'/en/':'/'}">${en?'Home':'回型錄入口'}</a> · <a href="${en?'/en/offline/':'/offline/'}">${en?'Help':'服務說明'}</a></main></html>`,
    {status:503,headers})
}

export default class LabWorker extends EmDashWorker {
  override async scheduled(controller:ScheduledController) {
    await expireReceipts(controller.cron, env as {DB:D1Database; INQUIRY_MODE?:string})
  }
  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const expected = new URL(import.meta.env.SITE!)
    if (expected.protocol==='https:' && (url.origin!==expected.origin ||
        request.headers.has('Host') && request.headers.get('Host')!==expected.host))
      return new Response(null,{status:421,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex'}})
    const probe = import.meta.env.CHIA_LOCAL_PROBE && ['127.0.0.1', 'localhost'].includes(url.hostname)
      && request.headers.get('x-lab-probe') === 'local'
    const catalog = ['GET','HEAD'].includes(request.method) && url.pathname!=='/_image' &&
      !/^\/(?:_emdash|_astro|mix|api|@vite|@id|node_modules|src|(?:en\/)?offline)(?:\/|$)/.test(url.pathname)
    // An error may happen before Astro's page code (e.g. CMS runtime init).
    // Never convert API/auth/write failures into successful HTML responses.
    let res:Response
    try {
      const denied = authBoundary(request, import.meta.env.SITE, import.meta.env.DEV && !!import.meta.env.CHIA_DEV_LAB, env)
      const run = async () => (await mediaGuard(request, url, (env as {DB:D1Database}).DB, async req => super.fetch(req))) ?? super.fetch(request)
      res = denied ?? (import.meta.env.CHIA_LOCAL_PROBE && probe
        ? await (await import('./meter')).measured(run, catalog && request.headers.get('x-lab-offline')==='local')
        : await run())
      if(catalog && res.status>=500){
        await res.body?.cancel().catch(()=>{})
        res=unavailable(url,res)
      }
    } catch(error) {
      console.error('Request failed',error instanceof Error?error.name:'Error')
      res = catalog ? unavailable(url) : Response.json({success:false,error:{code:'REQUEST_FAILED'}},{status:500})
    }
    if (res.status === 101) return res
    const out = new Response(res.body, res)
    if (!import.meta.env.CHIA_PUBLIC || !catalog || !res.ok || url.searchParams.has('preview') || url.pathname === '/_image')
      out.headers.set('x-robots-tag', 'noindex, nofollow, noarchive')
    if (!url.pathname.startsWith('/_emdash/') || /^\/_emdash\/(?:admin\/(?:invite|login|setup)|api\/(?:auth|setup))/.test(url.pathname))
      out.headers.set('Referrer-Policy',url.pathname.startsWith('/catalog-order')?'same-origin':'no-referrer')
    out.headers.set('X-Content-Type-Options','nosniff')
    if (!res.ok || url.pathname.startsWith('/_emdash/') || url.pathname.startsWith('/api/') ||
        url.pathname.startsWith('/catalog-order') || url.pathname === '/_image' || out.headers.has('Set-Cookie')) {
      out.headers.set('Cache-Control','private, no-store')
      for (const key of ['CDN-Cache-Control','Cloudflare-CDN-Cache-Control','Surrogate-Control']) out.headers.delete(key)
    }
    if (url.protocol === 'https:') out.headers.set('Strict-Transport-Security', 'max-age=86400')
    out.headers.set('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=()')
    if (probe) out.headers.set('x-lab-runtime', 'worker')
    return out
  }
}
