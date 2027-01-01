import {photoGuard} from './images/guard.ts'
import { catalogGuard } from './approval/guard.mjs'
import { versionGuard, publicUrlGuard } from './approval/version.mjs'
import { withReferenceGuard } from './approval/reference.mjs'
import { codeGuard } from './approval/code.mjs'
import { workflowGuard } from './approval/workflow.mjs'
import { pairedMenu } from './navigation/paired-menu.mjs'
import { defineMiddleware } from 'astro:middleware'

// The only public catalogue indexes here are our locale-aware routes. Native
// discovery endpoints do not know about english_enabled or our two-field model.
export const onRequest = defineMiddleware(async (context, next) => {
  const invalid = photoGuard(context.url)
  if (invalid) return invalid
  const blocked = await workflowGuard(context)
  if (blocked) return blocked
  const {url} = context
  const path = url.pathname
  if (/^\/(?:en\/)?sitemap-[^/]+\.xml\/?$/i.test(path)
      || /^\/_emdash\/api\/search(?:\/suggest)?\/?$/i.test(path)) {
    return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
  }
  try {
    // A rejected bulk action must never occupy a write slot. Validate the
    // reviewed token before admission. EmDash still compares it on commit.
    const stale = await versionGuard(context)
    if (stale) return stale
    // Keep read-only checks inside admission but separate from the native
    // mutation. A failed preflight cannot have committed content.
    return await withReferenceGuard(context, next, async () =>
      await catalogGuard(context) ?? await pairedMenu(context) ?? await publicUrlGuard(context) ?? codeGuard(context))
  } catch (error) {
    if (!(error instanceof Error) || error.message !== 'REFERENCE_SNAPSHOT_UNAVAILABLE') throw error
    const headers={'Cache-Control':'private, no-store','Retry-After':'60'}
    if (path.endsWith('.json')) return Response.json({error:'catalogue_unavailable'},{status:503,headers})
    return new Response(path.startsWith('/en/')?'Catalogue temporarily unavailable':'商品資料暫時無法讀取，請稍後再試。',{status:503,headers})
  }
})
