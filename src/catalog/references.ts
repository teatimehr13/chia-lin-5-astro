import { env } from 'cloudflare:workers'
import {category, type Category, type Lang, type Row} from './model'
import { groupId } from './public-read.ts'
export { groupId }

// EmDash 1.8 lacks a collection references option (#4100). Fast anonymous
// routes don't always expose locals.emdash.db. Read only published category
// assignments using the local D1 binding. No revision or draft JSON is joined.
// Read only the published directory keys for counting, locale, ordering and
// substring matching. The native CMS query hydrates at most one page of cards.
// This is intentionally bounded by the 175-item use case, not a full-text engine.
export async function directory():Promise<Row[]> {
  const { DB } = env as {DB:D1Database}
  const {results}=await DB.prepare(`
    SELECT id, translation_group AS translationGroup, slug, status, code, nhi, title_zh, title_en, english_enabled
    FROM ec_products WHERE deleted_at IS NULL AND status='published' AND locale='zh-TW'
    ORDER BY rank, slug, id`).all<Row>()
  return results.map(row=>({...row,english_enabled:row.english_enabled===1}))
}

export async function publishedLinks(products:Row[], lang:Lang) {
  const { DB } = env as {DB: D1Database}
  const groups = [...new Set(products.map(groupId).filter(Boolean))]
  const result = new Map<string, Category[]>()
  for (let i=0;i<groups.length;i+=80) {
    const keys = groups.slice(i,i+80)
    const placeholders = keys.map(()=>'?').join(',')
    // SQLite otherwise chooses the 43 categories before the selected parent
    // keys. CROSS JOIN ... ON keeps each lookup on the indexed child group.
    const links = await DB.prepare(`
      SELECT edge.parent_group, cat.slug, cat.title_zh, cat.title_en, cat.status
      FROM _emdash_content_references AS edge
      JOIN _emdash_relations AS rel ON rel.id = edge.relation_id
      CROSS JOIN ec_product_categories AS cat ON cat.translation_group = edge.child_group
      WHERE rel.slug='products_categories' AND rel.parent_collection='products'
        AND rel.child_collection='product_categories' AND edge.parent_group IN (${placeholders})
        AND cat.deleted_at IS NULL AND cat.status='published' AND cat.locale='zh-TW'
      ORDER BY cat.rank, edge.sort_order`).bind(...keys).all<Row & {parent_group:string}>()
    for(const link of links.results){
      const value = category(link, lang)
      if(!value) continue
      const current = result.get(link.parent_group) ?? []
      current.push(value)
      result.set(link.parent_group,current)
    }
  }
  return result
}
