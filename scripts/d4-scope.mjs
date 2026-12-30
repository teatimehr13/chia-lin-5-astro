// Read three local source trees. No network, database, build or server required.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {resolve} from 'node:path'

const root = resolve(import.meta.dirname,'..')
const trees = {'4B':resolve(root,'../chia-lin-4b-astro'), '4D-1':resolve(root,'../chia-lin-4d1-astro'), '4D':root}
const count = rows => ({files:rows.length, lines:rows.reduce((n,row)=>n+row.lines,0)})
const group = (rows,key) => Object.fromEntries(Object.entries(Object.groupBy(rows,key)).map(([k,v])=>[k,count(v)]))
const total = (rows,pattern) => count(rows.filter(r=>pattern.test(r.path)))
const main = ['presentation','integration','plugin','highRisk']
const archive = /^src\/catalog\/(?:live|references)\.ts$/
const omit = /^public\/mix\/(?:pictures\.js|icons\.js|common\/fonts\/noto-tc\.css|motion\/(?:base|blur|fade|glide|letter|trace|wipe)\.css)$/
const admin = /^src\/(?:admin2a\/|site\/admin\.mjs|locale\/admin\.|topics\/admin\.)/
const tools = /^scripts\/(?:(?:data175|import175|load-lab|local|provision|runtime|search-schema|site-cms|site-cms-source|four-lab|four-migrate|four-snapshot|nav4b-seed|perf4b-index|image4b-static|d1-install|d1-backup|d4-local|d4-model|d4-perf-css|d4-ui-install)\.mjs|wp-ref\/)/
function classify(path,detached) {
  if (omit.test(path)) return 'excluded'
  if (/^src\/(?:components\/|styles\/|catalog\/(?:feeds|labels|pagination)\.ts|visual\/)|^scripts\/(?:phase2a-pages\/|visual4b-install\.mjs)/.test(path)
     || detached && archive.test(path)) return 'legacy'
  if (path==='cms/site.mjs'||tools.test(path)) return 'operations'
  if (/^scripts\/|\.test\.mjs$|^src\/meter\.ts$/.test(path)) return 'tests'
  if (/^public\/mix\/|^src\/site\/.*\.astro$/.test(path)) return 'presentation'
  if (/^src\/(?:approval|admin2a)\/(?:index|plugin)\.mjs$/.test(path)) return 'plugin'
  if (admin.test(path) || /^src\/(?:approval\/|middleware\.|images\/guard\.|site\/catalogue\.ts|pages\/api\/catalog-order\.ts|sorting\/save\.ts|catalog\/snapshot\.ts)/.test(path)) return 'highRisk'
  assert.ok(path.startsWith('src/') || path.includes('.config.'),path)
  return 'integration'
}

// Primary responsibility of whole files. Shared hours and incremental hours per site per year.
// Reallocate 4C A maintenance, plus a range for the newer safeguards. Do not add to A again.
const responsibilities = {
  base:{name:'網站基礎',scope:'建置、Worker、圖片、公開讀取上下文、錯誤回退、備份與升版驗收',shared:[5,5],perSite:[1.9,1.9]},
  editorial:{name:'形象與部落格',scope:'內容、導覽、SEO、消息分類、編輯器通用入口與媒體',shared:[6,7],perSite:[1.5,1.8]},
  bilingual:{name:'雙語',scope:'共用一筆內容的缺譯、發布提示與可見性，獨立語系另估',shared:[2,3],perSite:[0.45,0.65]},
  b2b:{name:'B2B',scope:'型錄資料、關聯、排序、選品身分與詢價預覽，未含送達',shared:[13,16],perSite:[2.5,3.0]},
  client:{name:'嘉林',scope:'MIX、核定頁面、舊網址、藥品欄位、品號、客戶專屬工作流與覆核',shared:[12,15],perSite:[3.0,3.5]}
}
function owner(p) {
  if (/^src\/locale\//.test(p)) return 'bilingual'
  if (/^src\/(?:catalog\/public-read\.ts|images\/|worker\.|env\.|live\.config\.|pages\/(?:en\/)?offline\.|site\/Unavailable\.)|\.config\./.test(p)) return 'base'
  if (/^src\/(?:site\/(?:content|feeds|metadata)\.|navigation\/|topics\/|pages\/(?:en\/)?(?:index\.json|sitemap\.xml)\.|admin2a\/(?:index|plugin|options|editor|published)\.)/.test(p)) return 'editorial'
  if (/^src\/(?:catalog\/|sorting\/|pages\/(?:api\/|catalog-order\.)|inquiry\/|approval\/reference\.|admin2a\/picker\.)/.test(p)) return 'b2b'
  return 'client'
}

// Static indicators count source locations, never runtime invocation frequency.
// Expand dynamic ec_* names by reviewing each caller's allow-list.
const dynamic = {
  'src/approval/guard.mjs':['homepages','site_settings','news'],
  'src/approval/reference.mjs':['products','product_categories','homepages'],
  'src/pages/api/catalog-order.ts':['products','product_categories','news_categories'],
  'src/approval/version.mjs':['products','product_categories','news_categories','homepages','site_settings','site_pages','news']
}
function signals(path,source) {
  const ids={}, tables=new Set()
  const mark=(key,line)=>{(ids[key]??=[]).push(line)}
  for(const [i,line] of source.split('\n').entries()) {
    if (/^\s*\/\//.test(line)) continue
    if (admin.test(path)) {
      if (/\b(?:querySelector(?:All)?|closest|getElementById)\(/.test(line)) mark('domLookup',i+1)
      if (/\bwindow\.fetch\s*=(?!=)\s*(?!original\b)\w+/.test(line)) mark('fetchWrap',i+1)
      if (/new MutationObserver\(/.test(line)) mark('observer',i+1)
      if (/\.dispatchEvent\(/.test(line)) mark('syntheticEvent',i+1)
    }
    if (/\b(?:getRequestContext|runWithContext)\(/.test(line)) mark('requestContext',i+1)
    if (/\b(?:_rev|draft_revision_id|live_revision_id)\b/.test(line)) mark('revisionTokenOrPointer',i+1)
    if (/\b(?:FROM|JOIN|INTO|UPDATE)\s+(?:ec_|_emdash_|revisions\b|chia_reference_write)|\.(?:selectFrom|leftJoin|innerJoin)\(['"](?:ec_|_emdash_|revisions\b)/.test(line)) {
      mark('sql',i+1)
      for(const [name] of line.matchAll(/\b(?:ec_[a-z_]+|_emdash_(?:content_references|relations)|revisions|chia_reference_write)\b/g)) tables.add(name)
      if (/\bec_(?![a-z])/.test(line)) {
        assert.ok(dynamic[path], 'Review dynamic table list in '+path)
        for(const name of dynamic[path]) tables.add('ec_'+name)
        if(path==='src/approval/guard.mjs' && /['"]\s*\+\s*collection/.test(line))
          for(const name of ['ec_products','ec_product_categories']) tables.add(name)
      }
    }
  }
  if (tables.size) ids.tables=[...tables].sort()
  return ids
}
function inventory(label,dir) {
  const files=(folder,ext)=>readdirSync(resolve(dir,folder),{recursive:true,withFileTypes:true})
    .filter(f=>f.isFile()&&ext.test(f.name)).map(f=>resolve(f.parentPath,f.name).slice(dir.length+1).replaceAll('\\','/'))
  const source=['astro.config.mjs','cloudflare.config.ts',...['src','public/mix','scripts','cms','fixtures']
    .flatMap(folder=>files(folder,/\.(?:ts|tsx|mjs|js|astro|css)$/))].sort()
  const text=path=>readFileSync(resolve(dir,path),'utf8')
  const record=path=>{
    const data=text(path)
    return {path,lines:data.split('\n').filter(line=>line.trim()).length,sha256:createHash('sha256').update(data).digest('hex')}
  }
  const consumers=source.filter(p=>p.startsWith('src/')&&main.includes(classify(p,false)))
    .filter(p=>!archive.test(p)&&/['"](?:[^'"]*\/)?catalog\/(?:live|references)(?:\.ts)?['"]/.test(text(p)))
  const detached=consumers.length===0
  assert.equal(detached,label==='4D')
  const rows=source.map(p=>{
    const category=classify(p,detached)
    return {...record(p),category,...(main.includes(category)?{owner:owner(p)}:{})}
  })
  const active=rows.filter(r=>r.owner)
  const high=active.filter(r=>r.category==='highRisk')
  const adminFiles=high.filter(r=>admin.test(r.path))
  const findings={}
  for (const {path} of active.filter(r=>r.path.startsWith('src/'))) {
    const marks=signals(path,text(path))
    if(Object.keys(marks).length) findings[path]=marks
  }
  const metrics={}
  for(const key of ['fetchWrap','observer','syntheticEvent','domLookup','requestContext','revisionTokenOrPointer','sql']) {
    const hit=active.filter(r=>findings[r.path]?.[key])
    metrics[key]={...count(hit),locations:hit.reduce((n,r)=>n+findings[r.path][key].length,0)}
  }
  const tables=[...new Set(Object.values(findings).flatMap(row=>row.tables??[]))].sort()
  const documents=[...readdirSync(dir).filter(p=>p.endsWith('.md')),
    ...['cms','fixtures','scripts','src'].flatMap(p=>files(p,/\.md$/))].sort().map(record)
  const generated=existsSync(resolve(dir,'public/optimized'))?files('public/optimized',/\.css$/).sort().map(record):[]
  const legacy=rows.filter(r=>archive.test(r.path))
  const classified=group(rows,r=>r.category)
  const summary={
    gross:count(rows),maintained:count(rows.filter(r=>r.category!=='excluded')),groups:classified,
    site:count(active),siteExceptPresentation:count(active.filter(r=>r.category!=='presentation')),
    mix:total(active,/^public\/mix\//),siteExceptMix:count(active.filter(r=>!r.path.startsWith('public/mix/'))),
    fixed4CPaths:count(detached?[...active,...legacy]:active),
    byResponsibility:group(active,r=>r.owner), highByResponsibility:group(high,r=>r.owner),
    highRisk:{admin:count(adminFiles),other:count(high.filter(r=>!admin.test(r.path)))},
    ui:{localeAndTopics:total(adminFiles,/^src\/(?:locale|topics)\//),conflicts:total(adminFiles,/\/conflicts\./),
      newPickerAndOptions:total(adminFiles,/\/(?:options|picker)\./)},
    directSignals:metrics, internalTables:tables.filter(t=>!t.startsWith('chia_')),ownTables:tables.filter(t=>t.startsWith('chia_')),
    scripts:total(rows,/^scripts\//),documents:count(documents),excludedBundles:count(generated),
    oldCatalog:{consumers,detached,...count(legacy)}
  }
  return {summary,findings,rows,documents,generated}
}

const versions=Object.fromEntries(Object.entries(trees).map(([label,dir])=>[label,inventory(label,dir)]))
const b=versions['4B'].summary
assert.deepEqual(b.gross,{files:218,lines:24953})
assert.deepEqual(b.maintained,{files:208,lines:24768})
assert.deepEqual(b.site,{files:99,lines:11742})
for(const [key,value] of Object.entries({presentation:8975,integration:1587,plugin:62,highRisk:1118,tests:10360,operations:2070,legacy:596}))
  assert.equal(b.groups[key].lines,value,key)
assert.equal(versions['4D-1'].summary.site.lines,12178)

function delta(left,right) {
  const a=versions[left].summary, b=versions[right].summary
  const lines=(x,y)=>y.lines-x.lines
  const common=['maintained','site','siteExceptPresentation','siteExceptMix','fixed4CPaths','scripts']
  return {...Object.fromEntries(common.map(k=>[k,lines(a[k],b[k])])),
    groups:Object.fromEntries(Object.keys(b.groups).map(k=>[k,lines(a.groups[k],b.groups[k])])),
    admin:lines(a.highRisk.admin,b.highRisk.admin),otherRisk:lines(a.highRisk.other,b.highRisk.other),
    removedTables:a.internalTables.filter(k=>!b.internalTables.includes(k)),
    addedTables:b.internalTables.filter(k=>!a.internalTables.includes(k))}
}
async function checkBoundary() {
  const {getRequestContext,runWithContext}=await import('emdash')
  const {read,groupId}=await import('../src/catalog/public-read.ts')
  assert.equal(groupId({translationGroup:'   grp ',id:' row '}),'grp')
  assert.equal(groupId({translationGroup:' ',id:' row '}),'row')
  assert.equal(groupId({}),'')
  assert.equal(await read(async()=>123),123)
  for (const collection of ['products','news']) for (const allow of [false,true]) {
    const ctx={editMode:true,preview:{collection,id:'preview-id'}}
    await runWithContext(ctx,async()=>{
      const seen=await read(async()=>getRequestContext(),allow)
      assert.equal(seen.editMode,false)
      assert.equal(seen.preview,allow&&collection==='products'?ctx.preview:undefined)
      assert.equal(getRequestContext(),ctx)
      await assert.rejects(read(async()=>{throw Error('probe')}),/probe/)
      assert.equal(getRequestContext(),ctx)
    })
  }
  for(const [path,fn] of [['live','read'],['references','groupId']]) {
    const code=readFileSync(resolve(root,'src/catalog/'+path+'.ts'),'utf8')
    assert.ok(code.includes("import { "+fn+" } from './public-read.ts'")&&code.includes('export { '+fn+' }'))
  }
  return {passed:true,checks:['group and fallback','plain read','product and news preview x allow/deny','context restored on resolve and reject','legacy re-exports (source check only)']}
}
const report={
  utc:new Date().toISOString(),command:'node scripts/d4-scope.mjs',
  method:[
    '4C §5.1 非空行含註解。每檔只歸一類。主站為 presentation、integration、plugin、highRisk 合計。測試、操作工具、歷史實驗另列。scripts 是路徑切面，不再加總。meter 雖由 Worker 載入，沿用測試分類。',
    '排除十份既有生成、共用或資料資產。另列根目錄與程式目錄 Markdown、public/optimized 生成 CSS。資料、JSON、鎖檔、圖片、依賴、建置及證據檔不計。',
    '4C 的 3,562 行是主站扣 MIX。主站扣除整個呈現分類為 2,767 行。兩個切面分列 siteExceptMix、siteExceptPresentation。',
    'fixed4CPaths 保留舊 live、references 的整檔分類。4D 檢查主要目錄的直接匯入後，將兩檔轉列 legacy。此處為源碼責任，不代表打包體積。舊 pagination 仍依 4C 歸歷史用途。',
    'highRisk 沿用 4C 的整檔分類並加入 approval 新守衛及 snapshot。後台欄位即使改用官方介面仍保守計入，未將 CSS、純函式或混合檔拆行。低階上下文相依另標。',
    'directSignals 為主站 src 的靜態指標，locations 指匹配行，lines 為命中整檔行數，指標重疊不得相加。UI 查找涵蓋自建 DOM，未計 CSS 選擇器。非執行時呼叫量或完整 AST 分析。',
    '內表清單僅限主站直接查詢，動態表按允許集合人工展開。自建鎖表另列。關聯表仍見於歷史檔或測試，未驗 CMS 內部間接讀寫。',
    'byResponsibility 是主責切面，非可直接抽出的套件行數。工時以同模板、兩次相容升級、既有自動回歸及人工驗收估列，單位為小時／年，共用 shared ＋ 每站 perSite × N。區間為規劃假設，非實測、非依行數換算，與 4C／4D-1 估值重疊。'
  ],
  boundary:await checkBoundary(), responsibilities,dynamic,
  annualHours:Object.fromEntries(['shared','perSite'].map(key=>[key,[0,1].map(index=>
    Number(Object.values(responsibilities).reduce((sum,r)=>sum+r[key][index],0).toFixed(2))) ])),
  deltas:{'4B_to_4D-1':delta('4B','4D-1'),'4D-1_to_4D':delta('4D-1','4D'),'4B_to_4D':delta('4B','4D')},versions
}
mkdirSync(resolve(root,'evidence/4d'),{recursive:true})
writeFileSync(resolve(root,'evidence/4d/scope.json'),JSON.stringify(report,null,2)+'\n')
for(const [label,{summary}] of Object.entries(versions)) console.log(label,JSON.stringify(summary))
console.table(report.deltas)

