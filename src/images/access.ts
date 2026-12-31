import {mediaKey} from './pictures.ts'
import {photoGuard} from './guard.ts'

// Decide from the same currently published columns the renderer uses. A draft,
// a historical revision, an upload, or a stale media usage index is not a grant.
const live="status='published' AND deleted_at IS NULL AND locale='zh-TW' AND live_revision_id IS NOT NULL"
const uses = (column:string, prefix='$') => {
  const prop = (key:string) => "json_extract("+column+",'"+prefix+"."+key+"')"
  // SQLite's unary + removes the column affinity without changing its value.
  // IDs must be strings. This lets json_extract(photo,'$.id') use cl_public_photo.
  return prop('id')+"=+m.id AND COALESCE(NULLIF("+prop('meta.storageKey')+",''),NULLIF("+prop('storageKey')+",''),"+
    "CASE WHEN COALESCE("+prop('url')+","+prop('src')+")='/_emdash/api/media/file/'||m.storage_key THEN m.storage_key END)=m.storage_key"
}

export const approvalSQL = `SELECT 1 AS authorized FROM media m
 WHERE m.storage_key=? AND m.status='ready' AND m.mime_type IN ('image/webp','image/png','image/jpeg','image/avif','image/gif')
 AND (
   EXISTS(SELECT 1 FROM ec_products WHERE ${live} AND ${uses('photo')})
   OR EXISTS(SELECT 1 FROM ec_homepages WHERE ${live} AND slug='home' AND
     ((${uses('about_image_left')}) OR (${uses('about_image_right')}) OR EXISTS (
      SELECT 1 FROM json_each(slides) s WHERE s.key<5 AND ((${uses('s.value','$.desktop')}) OR (${uses('s.value','$.mobile')})))))
   OR EXISTS(SELECT 1 FROM ec_news WHERE ${live} AND ${uses('cover_image')})
   OR EXISTS(SELECT 1 FROM ec_site_settings WHERE ${live} AND slug='global' AND
     ((${uses('logo')}) OR EXISTS (SELECT 1 FROM revisions r WHERE r.id=live_revision_id AND
       ((${uses('r.data','$.share_image')}) OR (${uses('r.data','$.favicon')})))))
   OR EXISTS(SELECT 1 FROM ec_products WHERE ${live} AND EXISTS (
      SELECT 1 FROM json_each(gallery) g WHERE ${uses('g.value','$.photo')}))
 ) LIMIT 1`

// Raw files and all allowed transforms take the same path, before a possible
// 304, byte range or R2 download. Reject alternate encodings of these routes.
export async function mediaGuard(request:Request, url:URL, db:D1Database, fetchInternal:(r:Request)=>Promise<Response>) {
  const miss = () => new Response(null, {status:404, headers:{'Cache-Control':'private, no-store'}})
  const file = '/_emdash/api/media/file/'
  let path
  try { path=decodeURIComponent(url.pathname) } catch { return miss() }
  if (!/^\/(?:_emdash\/api\/media\/file(?:\/|$)|_image(?:\/|$))/i.test(path)) return
  if (path!==url.pathname || !['GET','HEAD'].includes(request.method)) return miss()
  if (path==='/_image') {
    const invalid=photoGuard(url)
    if (invalid) return invalid
    path=new URL(url.searchParams.get('href')!, url).pathname
  }
  if (!path.startsWith(file) || !mediaKey.test(path)) return miss()
  try {
    const {results}=await db.prepare(approvalSQL).bind(path.slice(file.length)).all()
    if (results.length) return
    // The native public-file route skips authentication. Only when necessary,
    // ask the native identity endpoint to resolve the same session and role.
    const cookie=request.headers.get('Cookie')
    if (!cookie) return miss()
    const me=await fetchInternal(new Request(new URL('/_emdash/api/auth/me', url),{headers:{cookie,Accept:'application/json'}}))
    const identity=await me.json<{success:boolean,data?:{role:number}}>()
    if (me.ok && identity.success && [40,50].includes(identity.data?.role??0)) return
    return miss()
  } catch {
    return new Response(null, {status:503,headers:{'Cache-Control':'private, no-store','Retry-After':'60'}})
  }
}
