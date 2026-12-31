import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { links } from '../../catalog/snapshot'
import { media } from '../../catalog/model'
import { collections, compareRank, numericRank, orderSnapshot, type Collection, type Entry } from '../../sorting/rank'

export const prerender = false
const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', 'Vary': 'Cookie' }
const reply = (value: unknown, status = 200) => Response.json(value, { status, headers })

// Read published columns only, including the ordered JSON on that same row.
async function readList(collection: Collection) {
  const { DB } = env as { DB: D1Database }
  async function list(name: Collection): Promise<Entry[]> {
    const fields = name === 'products' ? ['categories', 'related'] : name === 'product_categories' ? ['parent'] : []
    const { results } = await DB.prepare(`
      SELECT id, translation_group AS groupId, slug, title_zh AS title, title_en AS english,
        live_revision_id AS liveRevisionId, ${fields.map(field => field + ',').join(' ')}
        version, updated_at AS updatedAt, rank, ${name === 'products' ? 'code, nhi, photo, specification_zh AS spec,' : ''}
        CASE WHEN draft_revision_id IS NOT NULL THEN '待審草稿'
             WHEN scheduled_at IS NOT NULL THEN '已排程'
             WHEN live_revision_id IS NULL THEN '版本未確認' ELSE '' END AS locked
      FROM ec_${name} WHERE deleted_at IS NULL AND locale = 'zh-TW' AND status = 'published'
    `).all<Omit<Entry, 'groups' | 'related'> & { categories?: string, parent?: string, related?: string }>()
    return results.map(({ categories, parent, related, photo, ...row }) => {
      const ids = links({ categories, parent, related }, fields)
      let image: unknown = photo
      if (photo) {
        try { image = JSON.parse(photo) } catch { /* Older media fields can contain plain paths. */ }
      }
      return { ...row, photo: photo ? media(image) : undefined, rank: numericRank(row.rank),
        groups: ids.categories ?? ids.parent ?? [], related: ids.related ?? [] }
    }).sort(compareRank)
  }
  const [rows, categories] = await Promise.all([
    list(collection),
    collection === 'products' ? list('product_categories') : []
  ])
  return { rows, categories }
}

// POST is a read-only single-item preflight. Every mutation goes to EmDash's
// authenticated REST routes, including the native lock, hooks and revision CAS.
const handler: APIRoute = async ({ locals, url, request }) => {
  if (!locals.user?.id || locals.user.role !== 50) return reply({ error: '限管理員使用' }, 403)
  const key = url.searchParams.get('collection') ?? 'products'
  if (!Object.hasOwn(collections, key)) return reply({ error: '未知集合' }, 400)
  const preflight = request.method === 'POST'
  if (preflight && (request.headers.get('origin') !== url.origin ||
      request.headers.get('X-EmDash-Request') !== '1')) return reply({ error: '請由站內操作' }, 403)
  try {
    const data = await readList(key as Collection)
    if (!preflight) return reply(data)
    const input = await request.json().catch(() => null) as { versions?: unknown, ids?: unknown } | null
    if (!Array.isArray(input?.ids) || input.ids.length !== 1 || !Array.isArray(input.versions))
      return reply({ error: '請逐筆確認排序與版本' }, 400)
    const id = input.ids[0]
    if (!data.rows.some(row => row.id === id && !row.locked) ||
        JSON.stringify(input.versions) !== JSON.stringify(orderSnapshot(data)))
      return reply({ error: '清單已更新或有待審草稿' }, 409)
    return reply({ ok: true })
  } catch {
    return reply({ error: '無法讀取清單，請確認集合已設定。' }, 503)
  }
}
export const GET = handler
export const POST = handler
