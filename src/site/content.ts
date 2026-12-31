import {socialLink,modes} from './settings.mjs'
import { allowsEnglish } from '../locale/rules.mjs'
import { compareRank } from '../sorting/rank.ts'
import { getEmDashCollection, getEmDashEntry, getRequestContext, runWithContext } from 'emdash'
import { record, str, type Lang, type Row } from '../catalog/model.ts'
import approved from '../../cms/site-copy.json' with { type: 'json' }

const rows = (value: unknown) => Array.isArray(value) ? value.map(record) : []
const text = (row: Row, field: string, lang: Lang) => str(row[field + '_' + lang])
const allowed = (value: unknown, options: string[]) => options.includes(str(value)) ? str(value) : ''
const published = (entry: { data: unknown } | null) => {
  const row = record(entry?.data)
  return row.status === 'published' ? row : {}
}

function image(value: unknown) {
  const item = record(value)
  const key = str(record(item.meta).storageKey) || str(item.storageKey)
  const path = key ? '/_emdash/api/media/file/' + key :
    (str(item.url) || str(item.src) || str(value)).replace(/^http:\/\/(?:localhost|127\.0\.0\.1):\d+/, '')
  const url = /^\/_emdash\/api\/media\/file\/[\w-]+(?:\.[\w-]+)?\.(?:png|jpe?g|webp|gif|avif)$/i.test(path) ? path : ''
  return { url, alt: url ? str(item.alt) : '' }
}

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

// Only generate the markup supported by these articles. Never forward stored HTML,
// untrusted element/attribute names, inline handlers or remote embeds to set:html.
export function renderBody(value: unknown) {
  const paragraphs: string[] = []
  let html = '', list = ''
  for (const block of rows(value)) {
    if (block._type !== 'block') continue
    const children = rows(block.children).filter(span => span._type === 'span' && typeof span.text === 'string')
    paragraphs.push(children.map(span => span.text).join(''))
    const content = children.map(span => {
      let body = escape(String(span.text)).replace(/\r?\n/g, '<br>')
      for (const mark of Array.isArray(span.marks) ? span.marks : []) {
        if (['strong', 'em', 'code', 'underline', 'strike-through'].includes(mark)) {
          const tag = mark === 'underline' ? 'u' : mark === 'strike-through' ? 's' : mark
          body = '<' + tag + '>' + body + '</' + tag + '>'
        } else {
          const href = str(rows(block.markDefs).find(m => m._key === mark && m._type === 'link')?.href)
          if (/^(?:mailto:[\w.+-]+@[\w.-]+|tel:\+?[\d-]+|\/(?!\/)[^\s\\]*|https?:\/\/[^\s\\]+)$/i.test(href))
            body = '<a href="' + escape(href) + '">' + body + '</a>'
        }
      }
      return body
    }).join('')
    const next = block.listItem === 'bullet' ? 'ul' : block.listItem === 'number' ? 'ol' : ''
    if (list !== next) {
      if (list) html += '</' + list + '>'
      if (next) html += '<' + next + '>'
      list = next
    }
    const tag = list ? 'li' : allowed(block.style, ['h2', 'h3', 'h4', 'h5', 'h6', 'blockquote']) || 'p'
    html += '<' + tag + '>' + content + '</' + tag + '>'
  }
  if (list) html += '</' + list + '>'
  return { html, plain: paragraphs.join(' ').replace(/\s+/g, ' ').trim() }
}

function excerpt(plain: string, lang: Lang) {
  const words = lang === 'zh' ? Array.from(plain) : plain.split(' ')
  return words.slice(0, 60).join(lang === 'zh' ? '' : ' ') + (words.length > 60 ? '…' : '')
}

function articlePath(row: Row, lang: Lang) {
  if (row.status !== 'published' || !str(row.title_zh) || !text(row, 'title', lang)) return ''
  if (lang === 'en' && !allowsEnglish('news',row)) return ''
  const slug = text(row, 'original_slug', lang) || str(row.slug)
  if (!/^[\p{L}\p{N}\p{M}_【】\-]+$/u.test(slug)) return ''
  return (lang === 'zh' ? '/' : '/en/') + slug + '/'
}

// Retain numeric WordPress IDs for the existing view. New articles are addressed
// by their CMS slug and get a stable, separate numeric DOM key from their row ID.
function articleKey(row: Row, lang: Lang) {
  const original = Number(row['original_id_' + lang])
  if (Number.isSafeInteger(original) && original > 0) return original
  let key = 0
  for (const char of str(row.id) + lang) key = (Math.imul(key, 31) + char.charCodeAt(0)) >>> 0
  return 2 ** 32 + key
}

export function topicDirectory(source: Row[], lang: Lang) {
  const topics=source.slice().sort(compareRank).flatMap(row=>{
    const key=str(row.slug),label=text(row,'title',lang)
    if(row.status!=='published'||!label||!str(row.title_zh)||!/^([\p{L}\p{M}\p{N}_-]+)$/u.test(key))return []
    return [{key,label,alternate:!!str(row.title_en)}]
  })
  return topics.map(t=>topics.some(o=>o.key!==t.key&&o.label===t.label)?{...t,label:t.label+' ('+t.key+')'}:t)
}
export function newsItems(source: Row[], lang: Lang, directory?:ReturnType<typeof topicDirectory>) {
  return source.flatMap(row => {
    const url = articlePath(row, lang)
    if (!url) return []
    const { html, plain } = renderBody(row['body_' + lang])
    const time = Date.parse(String(row.article_date))
    if (!Number.isFinite(time)) return []
    const date = new Date(time + 8 * 3600000).toISOString().slice(0, 10).replaceAll('-', '.')
    const selection=str(row.topic_key)||str(rows(row.topics)[0]?.key)
    const topics = directory?directory.filter(t=>t.key===selection):rows(row.topics).slice(0,1).flatMap(topic => {
      const key = str(topic.key), label = text(topic, 'label', lang)
      return label && /^[a-zA-Z0-9_-]+$/.test(key) ? [{ key, label }] : []
    })
    return [{
      id: articleKey(row, lang), url, title: text(row, 'title', lang), date, topics, selection, cover: image(row.cover_image),
      summary: text(row, 'summary', lang) || excerpt(plain, lang), content: html, plain,
      alternate: articlePath(row, lang === 'zh' ? 'en' : 'zh')
    }]
  }).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
}

export function homeContent(row: Row, lang: Lang, address: string, featured: string[]) {
  const zh = lang === 'zh'
  const scenes = approved.scenes.map(([key, label]) => [key, zh ? label : ''])
  const media: Record<string, { url: string; alt: string }> = {}
  const slides = rows(row.slides).slice(0, 5).flatMap(slide => {
    const scene = scenes.find(([key]) => key === slide.scene)
    if (!scene) return []
    const desktop = image(slide.desktop), mobile = image(slide.mobile)
    media[scene[0] + '.webp'] = desktop
    media[scene[0] + '-mobile.webp'] = mobile
    return [{ scene: scene[0], title: scene[1], alt: text(slide, 'alt', lang), desktop: desktop.url, mobile: mobile.url }]
  })
  const about_image_left = image(row.about_image_left), about_image_right = image(row.about_image_right)
  media['picking.webp'] = about_image_left
  media['dispatch.jpg'] = about_image_right
  const services = rows(row.services).slice(0, 4).map((service, index) => {
    const art = allowed(service.art, approved.services.map(s => s.art))
    const title = text(service, 'title', lang), eyebrow = text(service, 'eyebrow', lang)
    const summary = text(service, 'summary', lang)
    const old = approved.services[index]
    const unchanged = zh && old.art === art && old.title === title && old.eyebrow === eyebrow && old.summary === summary
    return { art, title, eyebrow, summary, unchanged }
  })
  const regions = rows(row.regions).slice(0, 3).map(region => {
    const old = approved.regions.find(item => item.region === region.region)
    const city = text(region, 'city', lang), name = text(region, 'name', lang)
    const hq = region.region === '北部'
    const description = hq ? address : text(region, 'description', lang)
    const compact = text(region, 'short', lang)
    const stale = zh && old && compact === old.short_zh && description !== old.description_zh
    const short = hq || stale ? description : compact || description
    const unchanged = zh && !!old && old.city_zh === city && old.name_zh === name &&
      (hq || (old.description_zh === description && old.short_zh === short))
    return { region: zh ? str(region.region) : city, city, name, description, short, unchanged }
  })
  const heading = text(row, 'heading', lang), summary = text(row, 'summary', lang)
  const about_1 = text(row, 'about_1', lang), about_2 = text(row, 'about_2', lang)
  const unchanged = {
    heading: zh && heading === approved.heading, summary: zh && summary === approved.summary,
    about_1: zh && about_1 === approved.about_1, about_2: zh && about_2 === approved.about_2
  }
  return { scenes, media, slides, heading, summary, about_1, about_2, about_image_left, about_image_right,
    about_button_text: text(row, 'about_button_text', lang), regions, services, featured, unchanged }
}

export function settings(row: Row, lang: Lang) {
  const seen = new Set<string>()
  const nav = rows(row.navigation).flatMap(item => {
    const key = allowed(item.section, ['about', 'service', 'products', 'area', 'news', 'contact'])
    const label = text(item, 'label', lang)
    if (!key || !label || seen.has(key)) return []
    seen.add(key)
    return [{ key, label }]
  })
  const address = str(lang==='en'?row.address_en:row.address)
  const info = { phone: str(row.phone), fax: str(row.fax), email: str(row.email), address }
  const settings = {
    english: str(row.title_en), intro: text(row,'intro',lang), favicon: image(row.favicon).url,
    share: image(row.share_image).url, mode: allowed(row.footer_menu,modes) || 'off',
    footer: text(row,'footer',lang), copyright: str(row.copyright),
    social: rows(row.social).filter(socialLink).map(item=>({platform:str(item.platform),url:str(item.url)}))
  }
  return { title: str(row.title_zh), logo: image(row.logo).url, info, nav, settings }
}

// Remove both draft overlay mechanisms for public content. A signed product
// preview must not make edits to shared settings, navigation or news visible.
function live<T>(read: () => Promise<T>) {
  const ctx = getRequestContext()
  if (!ctx?.editMode && !ctx?.preview) return read()
  return runWithContext({ ...ctx, editMode: false, preview: undefined }, read)
}

export function loadSiteSettings(lang: Lang) {
  return live(async () => {
    const result = await getEmDashEntry('site_settings', 'global')
    if (result.error) throw result.error
    return settings(published(result.entry), lang)
  })
}

export function loadContent(lang: Lang, options={home:true,articles:true}) {
  return live(async () => {
    const {publishedHome} = await import('../catalog/snapshot')
    const [site, main, pages, articles, terms] = await Promise.all([
      loadSiteSettings(lang),
      publishedHome(lang, options.home),
      getEmDashEntry('site_pages', 'pages'),
      options.articles?getEmDashCollection('news', { status: 'published', orderBy: { article_date: 'desc' } }):null,
      options.articles?getEmDashCollection('news_categories', {status:'published'}):null
    ])
    for (const result of [pages,articles,terms]) if (result?.error) throw result.error
    const page = published(pages.entry)
    const {primary,featured,featuredIds} = main
    const canHome=!!str(primary.heading_zh)&&(lang==='zh'||allowsEnglish('homepages',primary))
    const home=homeContent(options.home&&canHome?primary:{},lang,site.info.address,featured)
    const articlesLive=articles?.entries.map(entry=>record(entry.data))??[]
    const taxonomy=terms?.entries.map(entry=>record(entry.data))??[]
    const topics=topicDirectory(taxonomy,lang)
    const news=newsItems(articlesLive,lang,topics)
    const opposite=newsItems(articlesLive,lang==='zh'?'en':'zh',topicDirectory(taxonomy,lang==='zh'?'en':'zh'))
    const body=renderBody(page['privacy_body_'+lang])
    const canPrivacy=!!str(page.privacy_title_zh)&&!!renderBody(page.privacy_body_zh).plain&&(lang==='zh'||allowsEnglish('privacy',page))
    const privacy={title:canPrivacy?text(page,'privacy_title',lang):'',content:canPrivacy?body.html:'',plain:body.plain}
    const contactTitle=str(page.title_zh)?text(page,'title',lang):''
    const dual = {home:allowsEnglish('homepages',primary),privacy:allowsEnglish('privacy',page),contact:allowsEnglish('site_pages',page)}
    return {...site,home,news,topics,opposite,privacy,contactTitle,featured,featuredIds,canHome,dual}
  })
}

export type SiteContent = Awaited<ReturnType<typeof loadContent>>
export type NewsItem = SiteContent['news'][number]
