import {navigationTools} from './admin-tools.mjs'

// EmDash 1.8 exposes no menu field or source extension. Modify the small
// input seams of the installed admin at build time, not the package. The
// picker, forms, unsaved guard, hierarchy and drag handlers remain native.
// Both the Vite prebundle and packaged admin must match these anchors.
export function adaptMenus(code) {
  const start=code.indexOf('function AddMenuItemsDialog(')
  if(start===-1)return
  const react=code.slice(start,start+3000).match(/([\w$]+)\.useState\(readStoredSource\)/)?.[1]
  const input=code.slice(start,start+24000).match(/jsx\)?\(([\w$]+), \{\s*ref: labelRef,/ )?.[1]
  if(!react||!input)throw Error('Check EmDash menu React bindings')
  function change(section,from,to){
    const i=code.search(new RegExp('\\n(?:async )?function '+section+'\\('))
    const j=code.indexOf('\n}',i)
    const chunk=code.slice(i,j)
    const next=chunk.replace(from,to)
    if(i<0||j<0||chunk===next)throw Error('Check EmDash menu adapter '+section+' '+from)
    code=code.slice(0,i)+next+code.slice(j)
  }
  const add=(from,to)=>change('AddMenuItemsDialog',from,to)
  const editor=(from,to)=>change('MenuEditor',from,to)
  const list=(from,to)=>change('MenuList',from,to)
  const edit=(from,to)=>change('EditMenuItemDialog',from,to)
  // All unrelated menus and endpoints still use the native request.
  for(const [fn,arg] of Object.entries({fetchMenu:'name',createMenu:'input.name',createMenuItem:'menuName',
    updateMenuItem:'menuName',deleteMenuItem:'menuName',reorderMenuItems:'menuName'})){
    change(fn,'await apiFetch(','await chiaMenus.send('+arg+',')
  }
  code=code.replace('async function fetchMenus(',()=>`const chiaMenus=(${navigationTools.toString()})((...args)=>apiFetch(...args));\nasync function fetchMenus(`)
  editor('const { name } = useParams','const { name: routeName } = useParams')
  editor('const routeLocale =','const name=chiaMenus.primary(routeName); const canManage=useCurrentUser().data?.role===50; const routeLocale =')
  editor('queryFn: () => fetchMenu(name,','enabled: canManage, refetchOnWindowFocus:!chiaMenus.paired(name), refetchOnReconnect:!chiaMenus.paired(name), queryFn: () => fetchMenu(name,')
  editor('const openAdd =','if(!canManage)return "選單須由管理員編輯。";if(menu?.pairProblem)return menu.pairProblem;const openAdd =')
  editor('className: "ms-1.5 inline-flex align-[0.0625rem]"','className: chiaMenus.paired(name) ? "hidden" : "ms-1.5 inline-flex align-[0.0625rem]"')
  change('MenuItemRowBody',/children: \/\* @__PURE__ \*\/ [^\n]+?\(MenuItemDestination, \{ target \}\)/,
     'children: item.labelEn && !target.problem ? '+react+'.createElement("span",{className:"truncate text-sm text-kumo-subtle",title:target.url},item.labelEn,item.customUrl==="#area"&&!depth&&!item.children?.length?"（前台未顯示）":"") : '+react+'.createElement(MenuItemDestination,{target})')
  // Site-specific destinations plus native entry search, staging and parent selection.
  add('const sources =','const paired=chiaMenus.paired(menuName); const defaults =')
  add('const [chosenSource','const sources=paired?chiaMenus.sources:defaults;const [chosenSource')
  add('.useState(readStoredSource)','.useState(paired?"pages":readStoredSource)')
  add('storeSource(value);','if(!paired)storeSource(value);')
  add('if (sourceKind === "collection") {','if(paired&&(sourceKind==="pages"||sourceKind==="sections"))return chiaMenus.rows(sourceKind,needle,items); if (sourceKind === "collection") {')
  add('label: title,','label: title, labelEn:paired?(entry.data.title_en?.trim()||title):undefined,')
  add('detail: entryPath(sourceName, entry, manifest)','detail: paired?entry.data.title_en:entryPath(sourceName, entry, manifest)')
  add('const [customLabel,','const [customEnglish,setCustomEnglish]='+react+'.useState("");const [customLabel,')
  add('setCustomLabel("");','setCustomLabel("");setCustomEnglish("");')
  add(/(const key = .+customCounter\.current.+;[\s\S]*?)const takeCustom/,part=>part.replace(/\n(\s*)label([,\n])/g,'\n$1labelEn:paired?(customEnglish.trim()||label):undefined, label$2'))
  add('sourceKind === "custom" && /*','paired&&'+react+'.createElement('+input+',{label:"英文名稱",name:"labelEn",placeholder:"留空沿用中文名稱",value:customEnglish,disabled:saving,onChange:e=>setCustomEnglish(e.target.value)}),sourceKind === "custom" && /*')
  add('const unsaved = staged.length','const unsaved = !!customEnglish || staged.length')
  // LinkField also offers suggestions. Limit that second route to the
  // same supported collections without changing other EmDash forms.
  for(const adapt of [add,edit])adapt('(LinkField, {','(LinkField, { paired:chiaMenus.paired(menuName),')
  change('LinkField','{ label, link,','{ paired, label, link,')
  change('LinkField','const groups = useLinkSuggestions','const allGroups = useLinkSuggestions')
  change('LinkField','const match = useLinkMatch(url, locale);',`
    const groups=paired?allGroups.map(g=>({...g,items:g.items.filter(chiaMenus.supported)})).filter(g=>g.items.length):allGroups;
    const candidate=useLinkMatch(url,locale);
    const match=paired&&!chiaMenus.supported(candidate)?undefined:candidate;`)
  change('toEditValues','label: item?.label ?? "",','label: item?.label ?? "",labelEn:item?.labelEn??"",')
  change('sameValues','return a.label === b.label','return a.labelEn===b.labelEn && a.label === b.label')
  edit('label: values.label,','label: values.label, labelEn:chiaMenus.paired(menuName)?values.labelEn.trim()||values.label:undefined,')
  edit(/(\s+\/\* @__PURE__ \*\/ [\w$.(), ]+?\(LinkField, \{)/,
    part=>'chiaMenus.paired(menuName)&&'+react+'.createElement('+input+',{label:"英文名稱",name:"labelEn",placeholder:"留空沿用中文名稱",value:values.labelEn,onChange:e=>setField("labelEn",e.target.value)}),'+part)

  // Only one card per slot. Never expose split-menu deletion through it.
  list('const { data: menus, isLoading }','const canManage=useCurrentUser().data?.role===50;const { data: allMenus, isLoading }')
  list('const createMutation =','const menus=chiaMenus.menuList(allMenus||[]);const createMutation =')
  list('const handleCreateOpenChange =','if(!canManage)return "選單須由管理員編輯。";const handleCreateOpenChange =')
  list('setCreateLabel("");','setCreateLabel("頁尾選單");')
  list('setCreateName("");','setCreateName("footer-zh");')
  list('setNameEdited(false);','setNameEdited(true);')
  list('guardUnsavedInput(createLabel !== "" || createName !== "",','guardUnsavedInput(false,')
  list('className: "flex flex-wrap items-center gap-2"','className: allMenus?.some(m=>/^footer-(en|zh)$/.test(m.name))?"hidden":"flex flex-wrap items-center gap-2"')
  list(/(ref: createFormRef,[\s\S]*?children: \[)[\s\S]*?(\/\* @__PURE__ \*\/ [\w$.(), ]+?\(DialogError,)/,'$1$2')
  change('MenuCard','children: menu.name','children: chiaMenus.paired(menu.name)?"中英文共用":menu.name')
  change('MenuCard','className: "relative z-10 -me-1.5 shrink-0"','className: chiaMenus.paired(menu.name)?"hidden":"relative z-10 -me-1.5 shrink-0"')
  // Prefer explicit Chinese labels to mixed-language controls in zh-TW.
  const words={
    'Add items':'新增項目','Add to':'加入位置','Add item inside':'新增子項目','In menu':'已加入',
    'No items yet':'尚無選單項目','Add pages, posts, categories, or links to build this menu.':'新增頁面、首頁區塊、分類、商品、消息或自訂連結。',
    'Nothing here yet.':'目前沒有項目。','Load more':'載入更多',
    'Edit menu item':'編輯選單項目','Change how this item shows in the menu.':'中英文共用連結及排序。',
    'Top level':'最上層','Source':'來源','Label':'中文名稱','Add another link':'再加一個連結',
    'Pick from any source, then add them all at once.':'選擇連結來源，可以一次勾選多個項目。',
    'Indent':'設為子項目','Outdent':'提升一層','Move up':'上移','Move down':'下移',
    'Create Menu':'建立頁尾選單','Create menu':'建立頁尾選單',
    'Give this navigation a label and a site identifier.':'完成後，請在「網站設定 → 頁尾設定」選擇獨立頁尾選單。',
    'Manage navigation menus for your site':'中英文共用連結和順序，點選項目即可編輯兩種語言的名稱。'
  }
  add(/i18n\._\(\{\s*id: "RjeW3P",\s*message: "[^"]+",\s*values: \{ 0: createdIds.length \}\s*\}\)/,'"已新增 "+createdIds.length+" 項"')
  add(/i18n\._\(\{\s*id: "eEzKKm",\s*message: "[^"]+",\s*values: \{ count \}\s*\}\)/,'"已選 "+count+" 項"')
  add(/i18n\._\(\{\s*id: "AIHKD4",\s*message: "[^"]+",\s*values: \{ count \}\s*\}\)/,'"新增 "+count+" 項"')
  for(const section of ['InMenuLabel','SortableMenuRow','MenuEditor','MenuList','EditMenuItemDialog','AddMenuItemsDialog']){
    const a=code.indexOf('\nfunction '+section+'('), b=code.indexOf('\n}',a)
    if(a<0||b<0)throw Error('Check EmDash menu messages '+section)
    const chunk=code.slice(a,b).replace(/_t\d*\(\{\s*id: "[^"]+",\s*message: "([^"]+)"\s*\}\)/g,
      (source,message)=>Object.hasOwn(words,message)?JSON.stringify(words[message]):source)
    code=code.slice(0,a)+chunk+code.slice(b)
  }
  return code
}

export function menuAdmin(){
  return {
    name:'chia-navigation',enforce:'pre',
    transform(code,id){
      if(id.includes('/@emdash-cms/admin/dist/')||id.includes('/.vite/deps/'))return adaptMenus(code)
    }
  }
}
