import {readFileSync,writeFileSync,readdirSync,mkdirSync,existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const root='evidence/'
const output=root+'4b/independent/'
mkdirSync(output,{recursive:true})
const report={at:new Date(),files:{},checks:[],flagged:[],http:{},browser:{},suite:{}}
const get=file=>{
  const buffer=readFileSync(root+file)
  report.files[file]=createHash('sha256').update(buffer).digest('hex')
  return buffer.toString(buffer[0]===255&&buffer[1]===254?'utf16le':'utf8')
}
const read=file=>JSON.parse(get(file+'.json'))
const current=file=>read('4b/'+file)
const check=(name,ok,counts={})=>{
  if(!ok)report.flagged.push(name)
  report.checks.push({name,ok:!!ok,...counts})
}
const quantile=(a,f)=>[...a].sort((x,y)=>x-y)[Math.ceil(a.length*f)-1]
const sha=f=>createHash('sha256').update(readFileSync(f)).digest('hex')
const snapshot=current('snapshot')
const prepared=current('migrate-prepared'),migration=current('migrate-interactive')
const subjects=['ec_products','ec_product_categories','ec_news']
check('frozen source and stable migration',snapshot.integrity&&
 subjects.map(t=>snapshot.dbInfo[0][t].n).join(',')==='176,44,6'&&
 [prepared,migration].every(r=>r.drafts.join(',')==='article-2729'&&r.again.length===0))
const original=read('source175')
check('source from previous phase identical',original.products.length===175&&original.categories.length===43&&
   sha('evidence/source175.json')===sha('../chia-lin-astro-site/evidence/source175.json'))
const lang=current('language/results'),rank=current('order/results'),nav=current('nav/run'),topics=current('topics/run')
check('language response assertions',lang.complete&&lang.reads.every(r=>r.expected===r.status)&&lang.existingDraftUnchanged&&
  lang.conflict.stale===409&&lang.conflict.puts===1&&lang.conflict.revisionPreserved&&!lang.network.length&&!lang.errors.length,
  {reads:lang.reads.length,events:lang.writes.length})
check('ordering expected 409s',rank.ok&&rank.http.filter(x=>x.status===409).length===3&&rank.console.every(s=>s.includes('409'))&&
  rank.http.every(x=>[200,409].includes(x.status)),{tests:rank.steps.length})
check('navigation',nav.done&&nav.checks.every(c=>c.ok)&&!nav.errors.length&&nav.writes.every(x=>x.status<300),{tests:nav.checks.length,writes:nav.writes.length})
check('topics',topics.passed&&topics.checks.every(c=>c.ok)&&topics.diagnostics.every(x=>x.http?[409,404].includes(x.http):/409|404/.test(x.console)),
  {tests:topics.checks.length,statuses:topics.diagnostics.filter(x=>x.http).map(x=>x.http)})
const regression=read('regression'),lifecycle=read('lifecycle'),account=read('access'),policy=read('policy'),conflict=read('conflicts')
const special=read('cms-editor'),cms=read('cms-lifecycle'),ui=read('cms-ui')
check('lifecycle and history',regression.complete&&lifecycle.complete&&Object.keys(lifecycle.checks).length===regression.verified&&
  Object.values(lifecycle.checks).every(Boolean)&&!Object.keys(lifecycle.differences).length&&Object.keys(lifecycle.history).length>=2,
  {tests:regression.verified,states:Object.keys(lifecycle.stages).length,stages:Object.keys(lifecycle.stages).filter(k=>/restore|history/i.test(k))})
for(const [key,d,actions] of [['permissions',account,account.http],['policy',policy,policy.actions]]){
  check(key,d.complete&&[...actions,...d.pages].every(x=>x.status===x.expected),{actions:actions.length,pages:d.pages.length})
}
check('editor stale saves',conflict.complete&&conflict.cases.every(x=>x.stale.status===409&&x.latestUntouched&&x.noBackgroundOverwrite&&x.staleWritesAfterRepeatedShortcutsAndSubmit===1)&&
  special.complete&&special.stale===409&&special.canceledOverwritePreservedBoth)
check('non-product UI and publication',ui.complete&&!ui.contentWrites&&cms.complete,{events:cms.events.length,reads:cms.reads})
const parity=read('parity'),visitor=read('visitor'),home=read('home/browser'),inquiry=read('inquiry/browser')
check('public archive and routes',parity.summary.ok&&[...parity.pages,...parity.resources].every(x=>x.errors.length===0)&&
  parity.pages.filter(x=>x.kind==='product').length===350&&parity.pages.filter(x=>x.kind==='category').length===86,
  {pages:parity.pages.length,assets:parity.resources.length,ended:parity.summary.ended})
for(const file of readdirSync(root+'4b').filter(x=>/^suite-\d+\.json$/.test(x)).sort()){
  for(const t of current(file.slice(0,-5)).tests)report.suite[t.name]={file,code:t.code,end:t.end}
}
check('latest suite status',Object.values(report.suite).every(x=>x.code===0))
check('visitor',visitor.complete&&!visitor.errors.length,{events:visitor.events.length,sitemap:visitor.sitemap})
check('home',home.tests.every(t=>t.pass)&&!home.errors.length&&!home.network.length,{cases:home.tests.length})
check('inquiry',inquiry.result==='通過'&&!inquiry.errors.length&&!inquiry.network.external&&!inquiry.network.contactFields&&
  report.suite['inquiry-browser']?.code===0,{cases:inquiry.checks.length,network:inquiry.network})
const src=current('images/inventory'),imgs=current('images/browser'),newPhoto=current('images/upload')
const variants=src.results.flatMap(x=>x.variants)
check('image inventory',src.results.length===src.identicalOriginals&&src.results.reduce((n,r)=>n+r.bytes,0)===src.totalBytes&&
  variants.filter(v=>v.over).length===src.oversized.length,{source:src.results.length,variants:variants.length,oversized:src.oversized})
check('upload',newPhoto.browserUpload&&newPhoto.identicalOriginal&&newPhoto.etag304&&newPhoto.published.every(x=>x.draftHidden&&x.published)&&
  newPhoto.variants.every(x=>x.format==='webp')&&!newPhoto.errors.length,{variants:newPhoto.variants.length})
check('image browser runs',imgs.rows.every(x=>!x.errors.length&&!x.blocked.length&&x.initial.overflow===0),{visits:imgs.rows.length})
report.imageComparisons={}
for(const width of [390,1440])for(const key of ['home','product','list']){
  report.imageComparisons[width+'-'+key]={}
  for(const version of ['before','after']){
    const rows=imgs.rows.filter(x=>x.version===version&&x.width===width&&x.key===key).map(x=>x.initial)
    report.imageComparisons[width+'-'+key][version]=Object.fromEntries(['networkBytes','imageRequests','lcp','cls'].map(field=>[field,quantile(rows.map(r=>r[field]),.5)]))
  }
}
const summary=current('perf/summary'),build=current('perf/builds')
for(const version of ['before','unindexed','after']){
  const run=current('perf/http-'+version)
  let samples=0
  const rows=report.http[version]={}
  for(const [key,items] of Object.entries(run.timings)){
    const t=items.map(x=>x.ttfb),probe=run.probes[key][0],d1=probe.d1
    const verified=summary.http[version][key]
    const row=rows[key]={n:t.length,p50:quantile(t,.5),p95:quantile(t,.95),bytes:items[0].bytes,...d1}
    row.matches=items.every(x=>x.status===probe.status)&&t.length===20&&run.probes[key].length===3&&
      run.probes[key].every(x=>JSON.stringify(x.d1)===JSON.stringify(d1))&&
      ['p50','p95','bytes','queries','read','written'].every(k=>row[k]===verified[k])&&!d1.missing
    samples+=items.length
  }
  check('timings '+version,run.complete&&Object.values(rows).every(r=>r.matches)&&run.build===build[version==='before'?'before':'after'].build,{samples,paths:Object.keys(rows).length})
  check('failure injection '+version,Object.entries(run.outages).every(([k,{failed,recovered}])=>
    failed.status===503&&failed.cache.includes('no-store')&&failed.retry==='60'&&recovered.status===run.probes[k][0].status),{count:Object.keys(run.outages).length})
  if(version==='unindexed')continue
  const chrome=current('perf/browser-'+version)
  check('Chrome '+version,chrome.complete&&chrome.build===run.build&&chrome.visits.every(v=>!v.issues.length&&!v.unfinished.length&&!v.overflow),{samples:chrome.visits.length})
  report.browser[version]=Object.fromEntries(['home','list','detail','news'].map(key=>{
    const visits=chrome.visits.filter(v=>v.key===key)
    return [key,{n:visits.length,imageBytes:quantile(visits.map(v=>v.imageBytes),.5),lcp:quantile(visits.map(v=>v.lcp),.5)}]
  }))
}
const localIndex=current('interactive-index'),study=current('perf/index'),spot=current('perf/spot')
check('code index and repeatability',[localIndex.result,study.first].every(x=>x.created&&x.integrity==='ok'&&[1,8,50].every(n=>x.after.plans[n].some(p=>p.includes('idx_cl4b_live_code'))))&&
 !localIndex.repeated.created&&!study.second.created)
check('build drift spot checks',spot.complete&&Object.values(spot.rows).every(v=>JSON.stringify(v.previous.d1)===JSON.stringify(v.current.d1)),
 {count:Object.keys(spot.rows).length,deltaBytes:Object.fromEntries(Object.entries(spot.rows).map(([k,v])=>[k,v.deltaBytes]))})
const visual=current('visual/run'),g=current('visual/guards'),rwd=current('visual/rwd')
check('native experiment',visual.complete&&g.complete&&rwd.complete&&visual.checks.every(c=>c.pass)&&g.checks.every(c=>c.pass)&&
 rwd.views.every(v=>!v.overflow)&&rwd.productMarkers===0,{gestures:visual.checks.length,guards:g.checks.length,views:rwd.views.length})
check('native stale overwrite reproduced',g.visualConflict.status===200&&g.visualConflict.overwrote&&!g.visualConflict.retainedWinner&&
 g.network.some(x=>x.role===50&&x.method==='PUT'&&!x.rev)&&g.network.some(x=>x.role==='admin-form'&&x.status===409&&x.rev)&&
 g.network.some(x=>x.role===40&&x.status===422),{staleFront:g.visualConflict})
for(const p of ['4b/unit.txt','tests.txt']){
 const log=get(p)
 check(p,/fail 0\b/.test(log)&&/skipped 0\b/.test(log),{passed:Number(log.match(/pass (\d+)/)?.[1])})
}
const suite=Object.keys(report.suite)
assert.ok(suite.length>=5)
report.buildFiles=readdirSync(root+'4b').filter(name=>/build|check/.test(name)&&!name.endsWith('.png'))
for(const name of report.buildFiles)if(existsSync(root+'4b/'+name)&&name.endsWith('.txt'))get('4b/'+name)
if(existsSync('.local/check-final.log')&&existsSync('.local/build-final.log')){
  const types=get('../.local/check-final.log'),buildLog=get('../.local/build-final.log')
  check('Astro type and production build',/0 errors\s+- 0 warnings\s+- 0 hints/.test(types)&&/\[build\] Complete!/.test(buildLog),
    {files:Number(types.match(/Result \((\d+) files\)/)?.[1]),largeChunkNotice:buildLog.includes('500 kB'),done:buildLog.match(/[\d:]+ \[build\] Complete!/)?.[0]})
}
for(const key of ['run-rights-language-order-menus','run-topics-inquiry']){
  const x=current('independent/'+key)
  check(key,x.ready&&x.checks.every(c=>c.pass)&&!x.errors.length&&!x.failed.length,{checks:x.checks.length,canceled:x.aborted.length})
}
const demo=current('independent/visual'),media=current('independent/media'),boundary=current('independent/boundary')
check('independent visual',demo.complete&&!demo.errors.length&&!demo.writes.length&&!demo.denied.length)
check('independent media',media.ok&&media.displayed.every(i=>!i.original&&!i.fallback)&&!media.errors.length)
check('independent language fallback',boundary.ok&&boundary.links.length===3&&boundary.links.every(l=>l.headerStatus===200))
const restored=current('independent/reload')
check('independent browser reload',restored.complete&&restored.load.disabled&&restored.ready.rows===11&&restored.queries.at(-1).codes.length===11&&
  !restored.queries.at(-1).codes.includes(restored.removed)&&!restored.nonReads.length&&!restored.errors.length)
writeFileSync(output+'audit.json',JSON.stringify(report,null,2))
console.log('checks',report.checks.length,'flagged',report.flagged,'files',Object.keys(report.files).length)
for(const [name,rows] of Object.entries(report.http))console.log(name,Object.keys(rows).filter(k=>!rows[k].matches))
console.log(report.suite,report.buildFiles,report.imageComparisons)
