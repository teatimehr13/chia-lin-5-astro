import {env} from 'cloudflare:workers'
import {record, str, visible, type Lang, type Row} from './model'

export function unavailable(): never {
  throw new Error('REFERENCE_SNAPSHOT_UNAVAILABLE')
}

function decode(value:unknown):unknown {
  try { return typeof value==='string' ? JSON.parse(value) : value }
  catch { unavailable() }
}

// D1 returns serialized JSON columns, the native preview API returns arrays.
// Never substitute a draft, another table or an empty list for malformed data.
export function links(raw: unknown, fields: string[]) {
  const row=record(decode(raw))
  const selection:Record<string,string[]>={}
  for (const key of fields) {
    const ids = decode(row[key])
    if (!Array.isArray(ids) || ids.some(id=>typeof id!=='string'||!id||id.trim()!==id) ||
      new Set(ids).size!==ids.length || key==='parent' && ids.length>1) unavailable()
    selection[key]=ids
  }
  return selection
}

export async function publishedHome(lang:Lang, withFeatured:boolean) {
  const {DB} = env as {DB:D1Database}
  const homes = await DB.prepare(`SELECT e.* FROM ec_homepages e
    WHERE e.slug='home' AND e.deleted_at IS NULL AND e.status='published' AND e.locale='zh-TW' LIMIT 2`)
    .all<Row>().catch(unavailable)
  if (homes.results.length>1) unavailable()
  const primary = homes.results[0]
  if (!primary) return {primary:{} as Row, featured:[] as string[], featuredIds:[] as string[]}
  for(const key of ['slides','about_image_left','about_image_right','services','regions'])
    primary[key]=decode(primary[key])
  if (!withFeatured) return {primary,featured:[] as string[],featuredIds:[] as string[]}
  const ordered = links(primary,['featured']).featured
  const result = await DB.prepare(`SELECT p.id,p.translation_group,p.slug,p.code,p.status,p.english_enabled,p.title_zh,p.title_en,
    p.ingredient_zh,p.ingredient_en,p.specification_zh,p.specification_en,p.indication_zh,p.indication_en,
    p.dosage_zh,p.dosage_en FROM ec_products p
    WHERE p.translation_group IN (SELECT value FROM json_each(?))
    AND p.deleted_at IS NULL AND p.status='published' AND p.locale='zh-TW'`)
    .bind(JSON.stringify(ordered)).all<Row>()
  // Keep the reviewed order without re-scanning the selection for every product.
  const byGroup=new Map(result.results.map(p=>[str(p.translation_group),p]))
  const picked=ordered.flatMap(id=>{
    const p=byGroup.get(id)
    return p && str(p.code) && visible({...p,english_enabled:p.english_enabled===1},lang) ? [p] : []
  }).slice(0,8)
  return {primary,featured:picked.map(p=>str(p.code)),featuredIds:picked.map(p=>str(p.id))}
}
