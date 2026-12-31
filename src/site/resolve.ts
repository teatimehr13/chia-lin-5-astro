import {englishName} from './settings.mjs'
import {intro,excerpt,productMeta} from './metadata'
import {getCatalogue,filterItems,itemForPath,cleanPath,type Catalogue} from './catalogue'
import {loadContent} from './content'
import {language,localPath,other,type Lang} from '../catalog/model'
import {limits} from '../inquiry/preview'

export function routes(lang:Lang){
  return lang==='en'?{home:'/en/',catalog:'/en/products/',news:'/en/latest-news/',inquiry:'/en/contact-us/',privacy:'/en/privacy/'}:
    {home:'/',catalog:'/products/',news:'/news/',inquiry:'/contact/',privacy:'/privacy-policy/'}
}
export async function resolveSite(url:URL){
  const lang=language(url),en=lang==='en', here=routes(lang),opposite=routes(other(lang))
  const params=new URLSearchParams(url.search)
  const path=cleanPath(url.pathname)
  const paged=path.match(/\/page\/(\d+)\/$/)
  const base=paged?path.slice(0,-paged[0].length)+'/':path
  const isSearch=base===localPath(lang,'/search/')||(base===here.home&&params.has('s'))
  const detail=base.startsWith(localPath(lang,'/drug/'))||base.startsWith(here.catalog)&&base!==here.catalog
  const detailSlug=detail?itemForPath(base,lang):undefined
  const homeRoute=base===here.home&&!isSearch
  const topicRoute=base.startsWith(here.news+'category/')
  const topicKey=topicRoute?base.slice(here.news.length+9,-1):params.get('news_topic')||''
  const listingRoute=detail||isSearch||base===here.catalog||base.startsWith(localPath(lang,'/categories/'))
  const articles=homeRoute||base===here.news||topicRoute||base.includes('/category/')||
    !listingRoute&&base!==here.privacy&&base!==here.inquiry&&/^\/(?:en\/)?[^/]+\/$/.test(base)
  const loading=loadContent(lang,{home:homeRoute,articles})
  const [catalog,content]=await Promise.all([
    homeRoute?loading.then(c=>getCatalogue(lang,undefined,c.featured)):getCatalogue(lang,detailSlug,listingRoute?undefined:[]),
    loading
  ])
  const {info,nav,logo,news,privacy,home,contactTitle}=content
  // The homepage resolves references first, then loads the selected cards.
  // A code reassigned between these two reads must not select another row.
  if (homeRoute && content.featured.some((code,i) =>
    !content.featuredIds[i] || !catalog.items.some(p=>p.code===code && p.productId===content.featuredIds[i])))
    throw Error('REFERENCE_SNAPSHOT_UNAVAILABLE')
  catalog.featured=content.featured
  const item=detail?catalog.items.find(p=>cleanPath(p.url)===base||here.catalog+p.slug+'/'===base):undefined
  const group=catalog.tree.find(p=>cleanPath(p.url)===base||localPath(lang,'/categories/'+p.slug+'/')===base)
  const topics=content.topics
  const currentTopic=topics.find(t=>t.key===topicKey)
  const story=news.find(p=>cleanPath(p.url)===base)
  // A legacy /page/N/ path wins over a conflicting news_page. The archive,
  // pager, article links and both languages all consume this same selection.
  const topic=currentTopic&&(!story||story.selection===topicKey)?topicKey:''
  const byTopic=(items:typeof news)=>topic?items.filter(n=>n.selection===topic):items
  const items=byTopic(news)
  const count=(items:typeof news)=>Math.max(1,Math.ceil(items.length/5))
  const last=count(items)
  const pos=story?items.indexOf(story):-1
  const value=Number(paged?.[1]||params.get('news_page')||(story?0:1))
  const validPage=Number.isSafeInteger(value)&&value>=1&&value<=last
  const num=validPage?value:Math.max(1,Math.floor(pos/5)+1)
  const archive={topic,items,last,pos,num,rows:items.slice((num-1)*5,num*5)}
  if(paged)params.set('catalog_page',paged[1])
  if(!params.has('size') && (paged||params.has('page')))params.set('size','24')
  const listing=filterItems(catalog,params,group?.slug)
  let page='missing',canonical='',alternate='',title='',switchFallback=''
  const {settings}=content
  const company=en ? settings.english || englishName : content.title||'嘉林藥品'
  let description=settings.intro || intro(en)
  if((base===here.catalog||group||isSearch)&&!listing.invalid){
    page='catalog'
    const selected=catalog.tree.find(t=>t.slug===(listing.subgroup||listing.category))
    canonical=selected?.url??here.catalog
    alternate=selected?.alternate??opposite.catalog
    title=listing.q?(en?'Search Results for “'+listing.q+'”':'「'+listing.q+'」的搜尋結果'):selected?.label??(en?'Products':'藥品')
    const query=new URLSearchParams()
    if(listing.q)query.set('q',listing.q)
    if(listing.page>1){
      title+=' · '+listing.page
      query.set('catalog_page',String(listing.page))
      if(listing.size!==12)query.set('size',String(listing.size))
      if(['name','brand','oldest'].includes(listing.order))query.set('catalog_order',listing.order)
      if(alternate&&(listing.q||listing.alternateTotal<=(listing.page-1)*listing.size)){
        switchFallback=alternate
        alternate=''
      }
    }
    if(query.size){
      canonical+='?'+query
      if(alternate)alternate+='?'+query
    }
  }else if(item&&!paged){
    const seo=productMeta(item,en,catalog.otherVariants)
    page='product';title=seo.title;description=seo.description
    canonical=item.url;alternate=catalog.preview?'':item.alternate
  }else if(story&&!paged){
    page='story';title=story.title;description=excerpt(story.plain,en);canonical=story.url;alternate=story.alternate
  }else if(topicRoute||base===here.news||base===(en?'/en/category/uncategorized-en/':'/category/uncategorized/')){
    if ((!topicKey||currentTopic)&&(!topicRoute||currentTopic)&&validPage){
      page='news'
      const suffix=currentTopic?'category/'+encodeURIComponent(topicKey)+'/':''
      const part=num>1?'?news_page='+num:''
      title=(currentTopic?currentTopic.label+' · ':'')+(en?'News':'最新消息')+(num>1?' · '+num:'')
      canonical=here.news+suffix+part
      if(!currentTopic||currentTopic.alternate){
        if(num<=count(byTopic(content.opposite)))alternate=opposite.news+suffix+part
        else switchFallback=opposite.news+suffix
      }
    }
  }else if(base===here.inquiry&&contactTitle&&!paged){
    page='inquiry';title=contactTitle;canonical=here.inquiry;alternate=content.dual.contact?opposite.inquiry:''
  }else if(base===here.privacy&&privacy.title&&!paged){
    page='privacy';title=privacy.title;description=excerpt(privacy.plain,en);canonical=here.privacy;alternate=content.dual.privacy?opposite.privacy:''
  }else if(base===here.home&&!isSearch&&!paged&&home.heading){
    page='home';canonical=here.home;alternate=content.dual.home?opposite.home:''
  }
  if(page==='missing')title=en?'Page not found':'找不到符合條件的頁面'
  const urls={...here,en:alternate||switchFallback,home:content.canHome?here.home:here.catalog,
    privacy:privacy.title?here.privacy:'',inquiry:contactTitle?here.inquiry:''}
  const front=page==='home'
  const postId=item?.wpId??story?.id??0
  // Keep only the catalogue fields needed for local search and quote selection.
  // Do not serialize unpublished languages, revision metadata or full drug text.
  const cards=page==='missing'?[]:clientCards(catalog,front,item?.slug)
  const {rows,...filter}=listing
  const payload={page,lang,base:'/mix/',urls,postId,code:item?.code||'',info,filter,
    home:front?home:undefined, catalog:{lang,groups:catalog.groups,tree:catalog.tree.map(({title,label,option,parent,parentSlug,rootSlug,url,alternate,slug})=>({title,label,option,parent,parentSlug,rootSlug,url,alternate,slug})),partial:page!=='catalog',items:cards,featured:catalog.featured},
    preview:{url:'/api/inquiry/',nonce:'local',limits}}
  return {page,settings,lang,en,urls,canonical,alternate,description,company,title,postId,info,nav,logo,news,privacy,home,contactTitle,
    item,story,topics,topicKey,archive,group,front,listing,catalog,payload,isSearch}
}
export type SitePage = Awaited<ReturnType<typeof resolveSite>>

export function clientCards(catalog:Catalogue,front=false,detail?:string){
  const siblings=catalog.related
  return catalog.items.filter(p=>!detail||(!catalog.preview&&p.slug===detail)||siblings.includes(p.slug)).map(p=>({
    noAlternate:p.alternate?undefined:true,productId:p.productId,selectionVersion:p.selectionVersion,wpId:p.wpId,brand:p.brand,name:p.name,title:p.title,code:p.code,photo:p.photo,url:p.url,group:p.group,groups:p.groups,groupSlug:p.groupSlug,groupSlugs:p.groupSlugs,
    subgroup:p.subgroup,spec:p.spec,alt:p.alt,fields:{nhi_code:p.fields.nhi_code,ingredient:front?p.fields.ingredient:undefined}
  }))
}
