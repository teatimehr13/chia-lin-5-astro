// EmDash 1.8 exposes extra columns, but no category filter slot or default
// custom field sort on existing stores. Retain its table, search, status,
// pagination, permissions and row actions. Adapt only the news query.
export function newsAdmin() {
  return {
    name:'chia-news-list',
    enforce:'pre',
    transform(source,id) {
      if (!id.includes('/@emdash-cms/admin/dist/') && !id.includes('/.vite/deps/')) return
      const start=source.indexOf('function ContentListPage() {')
      if (start<0 || source.includes('const clNewsList =')) return
      const end=source.indexOf('\n}',start)
      let page=source.slice(start,end)
      const react=page.match(/const \[sortOverride, setSortOverride\] = ([\w$]+)\.useState/)?.[1]
      const check=(text,from,to)=>{
        if (!text.includes(from)) this.error('Recheck EmDash news list after upgrade: '+from)
        return text.replace(from,()=>to)
      }
      if (!react||end<0) this.error('Recheck EmDash news hooks after upgrade')
      page=check(page,'const [sortOverride',`const clNewsList = (${newsList.toString()})(collection,${react},useQuery,fetchContentList);
        const [sortOverride`)
      page=check(page,'field: manifest?.collections[collection]?.dateField','field: collection==="news" ? "article_date" : manifest?.collections[collection]?.dateField')
      page=check(page,'search: searchTerm,','search: searchTerm, topic:clNewsList.topic,')
      page=check(page,'=> fetchContentList(collection, {','=> clNewsList.fetchPage(collection, {')
      page=check(page,'items: contentList.items,','items: clNewsList.decorate(contentList.items), newsFilter:clNewsList.filter,')
      page=check(page,'dateField: collectionConfig.dateField,','dateField: collection==="news" ? "article_date" : collectionConfig.dateField,')
      // The old product toggle records intent, not public availability.
      // Keep the stored flag intact for existing drafts and native API users.
      page=check(page,'const field = collectionConfig.fields[slug];',
        'if(collection==="products" && slug==="english_enabled")return []; const field = collectionConfig.fields[slug];')
      page=check(page,'const listColumns = (collectionConfig.listColumns','const listColumns = collection==="news" ? clNewsList.columns : (collectionConfig.listColumns')
      let code=source.slice(0,start)+page+source.slice(end)
      // EmDash reuses the list component across collections. Give each
      // collection its own router key, keeping in-list sorting mounted.
      code=check(code,'component: ContentListPage,',
        'component: ContentListPage, remountDeps: ({params})=>params.collection,')
      code=check(code,'function ContentList({ collection,','function ContentList({ newsFilter, collection,')
      // EmDash caches the shell role for five minutes and always renders
      // both Trash commands. Recheck on entry with its native user query.
      // Changing the row key also closes an open confirmation on role loss.
      code=check(code,'const tabPagination = activeTab',`const clCategoryTrash = activeTab!=="all" &&
          (collection==="product_categories" || collection==="news_categories");
        const clTrashUser = useQuery({...currentUserQueryOptions(),
          queryKey:["chia-category-trash",collection,activeTab],enabled:clCategoryTrash,staleTime:0,gcTime:0});
        const clReadOnly = clCategoryTrash && (userRole!==50 || !clTrashUser.isSuccess ||
          clTrashUser.fetchStatus!=="idle" || clTrashUser.data?.role!==50);
        const tabPagination = activeTab`)
      const row=code.match(/onRestore,\s*onPermanentDelete\s*\}, item\.id\)\)/)?.[0]
      const menu=code.slice(code.indexOf('function TrashedListItem(')).match(/children: \[[^\n]*\bRowActionsMenu, \{/)?.[0]
      if (!row || !menu || !code.includes('function currentUserQueryOptions()'))
        this.error('Recheck EmDash category Trash after upgrade')
      code=check(code,row,'onRestore:clReadOnly?undefined:onRestore, onPermanentDelete:clReadOnly?undefined:onPermanentDelete }, clReadOnly?"readonly-"+item.id:item.id))')
      const trashStart=code.indexOf('function TrashedListItem(')
      code=code.slice(0,trashStart)+check(code.slice(trashStart),menu,menu.replace('children: [','children: (onRestore || onPermanentDelete) && ['))
      // Native narrow rows collapse custom columns. Include the category
      // alongside the date in their existing wrapping metadata.
      const mobile=code.match(/statusBadge,\s*localeChip,\s*formattedDate\s*\]/)?.[0]
      if (!mobile) this.error('Recheck EmDash mobile news row after upgrade')
      code=check(code,mobile,mobile.replace('statusBadge,','collection==="news" ? item.data.topic_label : null, statusBadge,'))
      return check(code,'}), onStatusFilterChange &&','}), newsFilter, onStatusFilterChange &&')
    }
  }
}

// Self-contained because Vite also serves a pre-bundled admin chunk.
export function newsList(collection, React, query, read) {
  const active=collection==='news'
  const [chosen,choose]=React.useState('')
  React.useEffect(()=>choose(''),[collection])
  const topic=active ? chosen : ''
  async function all(type,options) {
    const rows=[],seen=new Set()
    for (let page=1;;page++){
      const data=await read(type,{...options,page,limit:100})
      for(const item of data.items){
        if(seen.has(item.id))throw Error('資料已變更，請重新整理。')
        seen.add(item.id)
        rows.push(item)
      }
      if(rows.length>=data.total)return rows
      if(!data.items.length)throw Error('無法完整載入列表，請重新整理。')
    }
  }
  const categories=query({
    queryKey:['content','news_categories','news-filter'],enabled:active,
    queryFn:()=>all('news_categories',{status:'published',locale:'zh-TW'})
  })
  if(!active)return {fetchPage:read,decorate:rows=>rows}
  const names=new Map((categories.data||[]).map(item=>[item.slug,item.liveData?.title_zh||item.data.title_zh]))
  const key=row=>row.data.topic_key||row.data.topics?.[0]?.key||'-'
  const h=React.createElement
  const filter=categories.error
    ? h('button',{type:'button',onClick:()=>categories.refetch()},'重新讀取分類')
    : h('select',{'aria-label':'消息分類','data-cl-category':'',value:topic,disabled:!categories.data,
        onChange:e=>choose(e.target.value)},[...new Map([['','所有分類'],['-','未分類'],...names])]
          .map(([value,label])=>h('option',{key:value,value},label)))
  // Imported posts keep their original topic in a repeater. The scalar
  // topic_key alone cannot filter these. Filter and sort before slicing.
  async function fetchPage(type,options){
    const byDate=options.orderBy==='article_date'
    if(!topic&&!byDate)return read(type,options)
    const items=await all(type,byDate?{...options,orderBy:'updatedAt'}:options)
    const rows=topic?items.filter(item=>key(item)===topic):items
    const date=item=>Date.parse(item.data.article_date)||0
    if(byDate)rows.sort((a,b)=>(date(a)-date(b))*(options.order==='asc'?1:-1)||a.id.localeCompare(b.id))
    const offset=(options.page-1)*options.limit
    return {items:rows.slice(offset,offset+options.limit),total:rows.length}
  }
  return {topic,filter,fetchPage,
    columns:[{slug:'topic_label',label:'消息分類',kind:'string'},{slug:'article_date',label:'顯示日期',kind:'datetime'}],
    decorate:rows=>rows.map(row=>({...row,data:{...row.data,
      topic_label:key(row)==='-'?'未分類':names.get(key(row))??(categories.data?'分類未發佈':'…')}}))
  }
}
