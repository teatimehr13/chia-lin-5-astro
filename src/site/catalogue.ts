import {env} from 'cloudflare:workers'
import { getEmDashEntry, getRequestContext } from 'emdash'
import paths from './paths.json'
import {compareRank,lineage} from '../sorting/rank'
import {selectionVersion} from '../inquiry/identity'
import {read, groupId} from '../catalog/public-read.ts'
import {links as selectedLinks, unavailable} from '../catalog/snapshot'
import {category, localPath, other, product, record, str, validSlug, visible, type Lang, type Row} from '../catalog/model'

const aliases = new Map(paths.products.map(p=>[p.slug,p]))
const categoryAliases = new Map(paths.categories.map(p=>[p.slug,p]))
export const cleanPath = (value:string) => {
  try { return decodeURIComponent(value).replace(/\/+$/,'')+'/' }
  catch { return '' }
}
export function productUrl(slug:string, lang:Lang) {
  return aliases.get(slug)?.[lang] ?? localPath(lang,'/drug/'+encodeURIComponent(slug)+'/')
}
export function categoryUrl(slug:string, lang:Lang) {
  return categoryAliases.get(slug)?.[lang] ?? localPath(lang,'/products/'+encodeURIComponent(slug)+'/')
}
// New entries have no historic WP number. The legacy presentation adapter only
// needs a positive numeric key. Match by BOTH key and visible code on submission.
function itemKey(id:string) {
  let n=0
  for(const ch of id)n=(Math.imul(n,31)+ch.charCodeAt(0))>>>0
  return 100000+n
}
async function taxonomy(lang:Lang) {
  const { DB } = env as { DB:D1Database }
  const result=await DB.prepare(`SELECT e.id,e.translation_group AS translationGroup,e.slug,e.title_zh,e.title_en,
      e.status,e.rank,e.parent
    FROM ec_product_categories e
    WHERE e.deleted_at IS NULL AND e.status='published' AND e.locale='zh-TW'`).all<Row>().catch(unavailable)
  const all=result.results.sort(compareRank)
  const parents=new Map(all.map(r=>[groupId(r),selectedLinks(r,['parent']).parent[0]]))
  const rows=new Map(all.map(r=>[groupId(r),r]))
  const tree=all.flatMap(r=>{
    const current=category(r,lang)
    if(!current)return []
    const parent=rows.get(parents.get(groupId(r))??'')
    const opposite=category(r,other(lang))
    return [{...current, key:groupId(r), parent:parent?category(parent,lang)?.title??'':'',
      parentSlug:parent&&category(parent,lang)?str(parent.slug):'', url:categoryUrl(current.slug,lang),
      alternate:opposite?categoryUrl(current.slug,other(lang)):'',otherTitle:opposite?.title??''}]
  })
  const bySlug=new Map(tree.map(c=>[c.slug,c]))
  const seen=new Set<string>(), repeated=new Set<string>()
  for(const c of tree) {
    if(seen.has(c.title))repeated.add(c.title)
    seen.add(c.title)
  }
  const label=(c:typeof tree[number])=>repeated.has(c.title)?c.title+' ('+c.slug+')':c.title
  return tree.map(c=>{
    const chain=lineage(c,t=>bySlug.get(t.parentSlug))
    return {...c, label:label(c),rootSlug:chain.at(-1)!.slug,
      option:chain.slice(0,Math.max(1,chain.length-1)).reverse().map(label).join(' › ')}
  })
}

// Read only the live directory. Never join draft_revision_id or overlay other
// records in preview. The indexed code predicate matches EmDash's partial index.
type Selection={titles:[string,string], categories:string[], related:string[]}
type LiveProduct = Row & {rank?:unknown, slug?:unknown, selection:Record<string,string[]>}
async function directory(codes?: string[],selection?:Selection,slug?:string):Promise<LiveProduct[]> {
  if(codes && !codes.length)return []
  const {DB}=env as {DB:D1Database}
  let where=codes?" AND (code IS NOT NULL)=1 AND code IN ("+codes.map(()=>'?').join(',')+")":""
  let values=codes??[]
  if(slug) {where=' AND e.slug=?'; values=[slug]}
  if(selection) {
    const {titles,categories,related}=selection
    // Include duplicate names even when the other item belongs to another family.
    if(categories.length || related.length) {
      where=` AND (trim(e.title_zh)=? OR (e.english_enabled=1 AND trim(e.title_en)=? AND e.title_en<>'') OR e.translation_group IN (SELECT value FROM json_each(?))
        OR EXISTS (SELECT 1 FROM json_each(e.categories)
          WHERE value IN (SELECT value FROM json_each(?))))`
      values=[...titles,JSON.stringify(related),JSON.stringify(categories)]
    }
  }
  const extra=slug?',gallery,packs,description_zh,description_en,notes_zh,notes_en,seo_title_zh,seo_title_en,seo_description_zh,seo_description_en':''
  const result=await DB.prepare(`SELECT e.id,translation_group AS translationGroup,rank,slug,status,english_enabled,code,nhi,photo,
    title_zh,title_en,specification_zh,specification_en,ingredient_zh,ingredient_en,
    indication_zh,indication_en,dosage_zh,dosage_en,alt_zh,alt_en${extra},e.categories,e.related
    FROM ec_products e
    WHERE e.deleted_at IS NULL AND e.status='published' AND e.locale='zh-TW'`+where)
    .bind(...values).all<Row>().catch(unavailable)
  return result.results.map((row):LiveProduct=>{
    for(const key of ['photo','gallery','packs']) if(typeof row[key]==='string') row[key]=JSON.parse(row[key])
    return {...row,english_enabled:row.english_enabled===1,selection:selectedLinks(row,['categories','related'])}
  }).sort(compareRank)
}

// Shared source for SSR and the local inquiry preview. No draft/translation
// overlays on the public list, even with a valid preview for one specific item.
export function getCatalogue(lang:Lang, detailSlug?:string, codes?:string[], withTree=true) {
  return read(async()=>{
    const [tree,initial]=await read(()=>Promise.all([withTree?taxonomy(lang):[],detailSlug?null:directory(codes)]))
    const groups=tree.filter(c=>!c.parent).map(c=>c.title)
    const lookup=new Map(tree.map(t=>[t.slug,t]))
    const ancestry=(t:typeof tree[number])=>lineage(t,c=>lookup.get(c.parentSlug))
    let preview=false
    let related:string[]=[]
    let detail:Row|undefined
    let links:{title:string,slug:string}[]=[]
    const assigned=(row:LiveProduct)=>tree.filter(t=>row.selection.categories.includes(t.key))
    let rows:LiveProduct[]=initial??[]
    const isCategory=detailSlug&&tree.some(t=>cleanPath(t.url)===localPath(lang,'/products/'+detailSlug+'/'))
    if(isCategory)rows=await directory()
    else if(detailSlug&&validSlug(detailSlug)){
      const signed=getRequestContext()?.preview
      if(signed?.collection==='products'){
        const {entry,error,isPreview}=await getEmDashEntry('products',detailSlug)
        if(error)throw error
        const value=record(entry?.data)
        if(entry&&isPreview&&signed.id===value.id&&value.slug===detailSlug&&visible(value,lang,true)){
          detail=value
          preview=true
          // Taxonomy changes are immediate, independent of the saved revision.
          const {DB}=env as {DB:D1Database}
          const saved=await DB.prepare('SELECT categories FROM ec_products WHERE id=? AND deleted_at IS NULL')
            .bind(signed.id).first<{categories:string}>()
          if(!saved)unavailable()
          const selection=selectedLinks({...value,categories:saved.categories},['categories','related'])
          links=tree.filter(t=>selection.categories.includes(t.key))
          related=selection.related
        }
      }
      if(!preview){
        const [value]=await directory(undefined,undefined,detailSlug)
        if(value&&visible(value,lang)){
          detail=value
          links=assigned(value)
          related=value.selection.related
        }
      }
      if(detail){
        const picked=links.flatMap(c=>lookup.get(c.slug)??[])
        const family=(picked.find(c=>c.parentSlug)??picked[0])?.rootSlug
        const keys=tree.filter(t=>t.rootSlug===family).map(t=>t.key)
        rows=await directory(undefined,{titles:[str(detail.title_zh),str(detail.title_en)],categories:keys,related})
        related=related.flatMap(key=>{
          const target=rows.find(row=>groupId(row)===key)
          return target&&visible(target,lang)&&target.slug!==detailSlug?[str(target.slug)]:[]
        })
      }
    }
    const choices:{row:Row,labels:typeof links}[]=rows.filter(r=>visible(r,lang)&&r.slug!==detail?.slug)
      .map(row=>({row,labels:assigned(row)}))
    if(detail)choices.unshift({row:detail,labels:links})
    const items=await Promise.all(choices.map(async ({row,labels},index)=>{
      const p=product(row,lang,labels.map(({title,slug})=>({title,slug})),[])
      const links=labels.flatMap(c=>lookup.get(c.slug)??[])
      const sub=links.find(c=>c.parentSlug)
      const groupSlug=(sub??links[0])?.rootSlug??''
      const group=lookup.get(groupSlug)?.title??''
      const branches=[...new Set(links.flatMap(ancestry))]
      const prev=aliases.get(p.slug)
      const originalCode=prev?.nhi[lang]??''
      // Only retain explicit source wording (e.g. mixed-code #89) if the
      // underlying code has not changed. Never synthesize a translation.
      const sourceCode=originalCode.match(/[A-Z]{1,2}\d{8,9}/i)?.[0]??''
      const nhi=prev?.code===p.code && sourceCode===p.nhi ? originalCode : p.nhi
      const split=p.title.indexOf(' ')
      const prefix=lang==='en'&&p.title.match(/^(?:Chia Lin|Ming Ta|Wei Ta|Huang Chia|Fu Sheng|Ming Te|Te Shan|Yueh Sheng|Fan Sheng|Fu Yuan|Shih Chuan|Hsin Hsi|Pou Ling|Yang Sheng|Chen Mao|Hua Lin) /)
      const brand=split<0||/^(?:小藥盒|Pill Jars\b)/.test(p.title)?'':prefix?prefix[0].trim():p.title.slice(0,split)
      const name=brand?p.title.slice(brand.length+1):p.title
      return {...p,brand,name,productId:str(row.id),selectionVersion:await selectionVersion(row),
        wpId:(lang==='en'?prev?.enId:prev?.id)??itemKey(str(row.id)),
        url:productUrl(p.slug,lang),alternate:visible(row,other(lang))?productUrl(p.slug,other(lang)):'',
        group,groupSlug,subgroup:sub?.title??'',subgroupSlug:sub?.slug??'',
        groups:branches.map(t=>t.title),groupSlugs:branches.map(t=>t.slug),
        rank:index,spec:p.specification,gallery:p.images,
        fields:{product_id:p.code,specification:p.specification,ingredient:p.ingredient,nhi_code:nhi,
          indication:p.indication,notes:p.notes,dosage:p.dosage}}
    }))
    // Keep the same item number visible in both languages when either name is ambiguous.
    const duplicateTitle=!!detail && rows.some(row=>row.slug!==detail.slug &&
      (['zh','en'] as const).some(l=>visible(detail,l,preview)&&visible(row,l)&&str(row['title_'+l])===str(detail['title_'+l])))
    // Use the same recommendations in the template and in the client picker.
    const current=detail&&items[0]
    const otherVariants=current ? items.slice(1).filter(p=>p.title===current.title && p.productId!==current.productId)
      .map(p=>p.specification) : []
    if(current?.subgroupSlug && !related.length){
      related=items.filter(i=>i.slug!==current.slug && i.groupSlug===current.groupSlug &&
        i.subgroupSlug===current.subgroupSlug).slice(0,4).map(i=>i.slug)
    }
    return {lang,tree,items,groups,featured:[] as string[],preview,related,duplicateTitle,otherVariants}
  },!!detailSlug)
}
export type Catalogue=Awaited<ReturnType<typeof getCatalogue>>
export type Item=Catalogue['items'][number]
export function itemForPath(path:string,lang:Lang){
  const old=localPath(lang,'/products/')
  if(path.startsWith(old))return path.slice(old.length,-1)
  return paths.products.find(p=>cleanPath(p[lang])===path)?.slug??path.slice(localPath(lang,'/drug/').length,-1)
}
export function filterItems(catalog:Catalogue,query:URLSearchParams,slug?:string) {
  const {items,tree,lang}=catalog
  // Keep legacy names and slugs only when the branch identifies one row.
  // A direct category path is authoritative. Never merge ambiguous branches.
  const main=query.get('category'),leaf=query.get('subgroup')
  const bySlug=new Map(tree.map(c=>[c.slug,c]))
  const matches=(c:typeof tree[number],v:string)=>c.slug===v||c.title===v
  const candidates=slug ? tree.filter(c=>c.slug===slug)
    : leaf ? tree.filter(c=>c.parentSlug&&matches(c,leaf)&&(!main||
      lineage(c,t=>bySlug.get(t.parentSlug)).slice(1).some(p=>matches(p,main))))
    : main ? tree.filter(c=>matches(c,main)) : []
  const invalidCategory=!slug&&(query.getAll('category').length>1||query.getAll('subgroup').length>1||
    (!!(leaf||main)&&candidates.length!==1))
  const target=candidates.length===1?candidates[0]:undefined
  const category=target?.rootSlug??''
  const subgroup=target?.parentSlug?target.slug:''
  const q=query.get('q')??query.get('s')??''
  const order=query.get('catalog_order')??query.get('sort')??'default'
  const size=[12,24,48].find(n=>String(n)===query.get('size'))??12
  const page=Number(query.get('catalog_page')||query.get('page')||1)
  const norm=(str:string)=>str.normalize('NFKC').toLowerCase().replace(/[\s-]/g,'')
  const term=norm(q)
  const list=items.filter(p=>(!target||p.groupSlugs.includes(target.slug))&&
    (!term||norm([p.title,p.spec,p.group,p.subgroup,p.code,p.fields.nhi_code].join(' ')).includes(term)))
  if(order==='oldest')list.reverse()
  if(order==='name'||order==='brand'){
    const key=(item:Item)=>item[order]
    list.sort((a,b)=>key(a).localeCompare(key(b),lang==='zh'?'zh-TW':'en',{numeric:true})||a.rank-b.rank)
  }
  return {category,subgroup,q,order,page,size,total:list.length,alternateTotal:list.filter(p=>p.alternate).length,rows:list.slice((page-1)*size,page*size),
    invalid:invalidCategory||!Number.isSafeInteger(page)||page<1||page>Math.max(1,Math.ceil(list.length/size))}
}
