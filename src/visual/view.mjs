import { getEmDashEntry, getEmDashCollection, getRequestContext } from 'emdash'
import { homeContent, renderBody } from '../site/content.ts'

// Only the 4616 installer imports this file. The public resolver still drives paths,
// availability, relationships, products, navigation and shared website settings.
function mode(astro, collection) {
  if (!import.meta.env.DEV || astro.url.port !== '4616' || ![40, 50].includes(astro.locals.user?.role)) return
  const ctx = getRequestContext()
  if (ctx?.preview) return ctx.preview.collection === collection ? 'signed' : undefined
  if (!ctx?.editMode) return
  const choice = astro.url.searchParams.get('visual')
  return choice === 'edit' || choice === 'draft' ? choice : undefined
}

export async function visualHome(astro, lang, home, address) {
  const state = mode(astro, 'homepages')
  if (!state) return { home }
  const result = await getEmDashEntry('homepages', 'home')
  if (result.error) throw result.error
  if (!result.entry || state === 'signed' && !result.isPreview) return { home }
  return {home: homeContent(result.entry.data, lang, address, home.featured),
    edit: state === 'edit' ? result.entry.edit : undefined }
}

export async function visualNews(astro, {page, lang, story}) {
  const privacy = page === 'privacy'
  const state = mode(astro, privacy ? 'site_pages' : 'news')
  const fields = new Map()
  const article = item => fields.get(item?.id)
  if (!state || !['news', 'story', 'privacy'].includes(page)) return {article}
  function bind(entry, prefix = '') {
    const {data} = entry
    const edit = state === 'edit' ? entry.edit : undefined
    const title = prefix+'title_'+lang, summary = 'summary_'+lang, body = prefix+'body_'+lang
    // Don't make a generated/truncated excerpt the value of an empty summary.
    return {edit, title: data[title], titleEdit: edit?.[title], summary: data[summary] || undefined,
      summaryEdit: data[summary] ? edit?.[summary] : undefined, body: data[body],
      bodyEdit: edit?.[body], html: renderBody(data[body]).html}
  }
  if (privacy) {
    const result = await getEmDashEntry('site_pages', 'pages')
    if (result.error) throw result.error
    if (result.entry && (state !== 'signed' || result.isPreview)) return {article, detail: bind(result.entry, 'privacy_')}
  } else {
    const result = await getEmDashCollection('news', {status: 'published'})
    if (result.error) throw result.error
    // Only map existing WordPress article IDs. Never identify an entry by
    // list position, translated title, or the current filter's order.
    for (const entry of result.entries) {
      const id = Number(entry.data['original_id_'+lang])
      if (id > 0 && (!story || id === story.id)) fields.set(id, bind(entry))
    }
  }
  return {article, detail: article(story), list: page === 'news' && state === 'edit'}
}
