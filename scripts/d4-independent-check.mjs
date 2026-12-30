// Evidence review at a point in time. Never rewrite prior evidence and keep
// incomplete trials in the inventory even when a later trial succeeded.
import fs from 'node:fs'
import {resolve,relative,basename} from 'node:path'
import {createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {root} from './runtime.mjs'
import {databaseFile} from './d1-install.mjs'
import {fingerprint} from './d1-independent.mjs'
assert.equal(basename(root),'chia-lin-5-astro')
const dir=resolve(root,'evidence/4d')
const start=new Date(),files={},sources=fingerprint(root),docs=new Map(),checks=[]
const sha=x=>createHash('sha256').update(x).digest('hex')
const read=fs.readFileSync
const sum=(xs,fn)=>xs.reduce((n,x)=>n+fn(x),0)
const count=xs=>Object.fromEntries(Object.entries(Object.groupBy(xs,x=>x)).map(([k,v])=>[k,v.length]))
const add=(test,data)=>{checks.push({test,data});console.log(test,JSON.stringify(data).slice(0,240))}
for(const entry of fs.readdirSync(dir,{recursive:true,withFileTypes:true})){
  if(!entry.isFile())continue
  const path=resolve(entry.parentPath,entry.name)
  const name=relative(dir,path).replaceAll('\\','/')
  if(name.startsWith('independent-check-'))continue
  const bytes=read(path)
  const info=files[name]={bytes:bytes.length,sha256:sha(bytes)}
  if(!name.endsWith('.json'))continue
  try{
    const decoded=bytes.toString(bytes[0]===255?'utf16le':'utf8').replace(/^\uFEFF/,'')
    const doc=JSON.parse(decoded)
    docs.set(name,doc)
    info.result=doc.complete??doc.passed??doc.ok??doc.success??'not labelled'
    info.time=doc.start??doc.started??doc.startedUTC??doc.utc??doc.startUTC
  }catch{info.result='parse error'}
}
const doc=name=>{assert.ok(docs.has(name),name);return docs.get(name)}
const choose=pattern=>{
  const found=[...docs.keys()].filter(k=>pattern.test(k)&&files[k].result===true).sort((a,b)=>new Date(files[b].time)-new Date(files[a].time))
  assert.ok(found.length,String(pattern))
  const chosen=found[0]
  files[chosen].selected=true
  return doc(chosen)
}
const step=(doc,label)=>doc.steps.find(item=>item.step===label).out
const control=choose(/^independent-control-/),pointer=choose(/^independent-pointer-/),release=choose(/^independent-release-/),browser=choose(/^independent-browser-/)
const source=choose(/^independent-restore-/),target=choose(/^independent-cycle-/)
const treeTest=choose(/^independent-tree-/)
assert.deepEqual(control.files,fingerprint(resolve(root,'../chia-lin-4d1-astro')))
for(const d of [pointer,release,browser,source,target,treeTest])assert.deepEqual(d.files,sources)
// The final catalogue card deliberately carries a third ancestor. Require
// byte-for-byte agreement within 4D, and check the known difference from 4D-1.
assert.deepEqual(step(treeTest,'physical hierarchy').levels,[10,33,1])
assert.deepEqual(step(treeTest,'published leaf'),step(pointer,'new edition verified'))
assert.deepEqual(step(release,'new edition verified'),step(pointer,'new edition verified'))
for(const lang of ['zh','en']){
  const {card:a,...original}=step(control,'new edition verified')[lang]
  const {card:b,...current}=step(pointer,'new edition verified')[lang]
  assert.notEqual(a,b)
  assert.deepEqual(current,original)
  const UI=step(treeTest,lang+' reloaded selection')
  assert.deepEqual(UI.products,['70'])
  assert.equal(UI.overflow,0)
}
for(const d of [pointer,release,control]){
  assert.equal(step(d,'publish and read back').reply.status,500)
  assert.deepEqual(step(d,'before draft'),step(control,'before draft'))
  assert.deepEqual(step(d,'after 500'),step(d,'restarted'))
}
const studio=choose(/^studio-.*\.json$/)
assert.equal(studio.checks.product_categories,44)
assert.ok(!studio.errors.length&&!studio.changes.length)
add('third level and release candidate',{lab:treeTest.id,levels:step(treeTest,'physical hierarchy').levels,
  cardMatchesNewTree:true,studioCategoryCount:studio.checks.product_categories})
assert.deepEqual(step(target,'restored tables'),step(source,'source tables'))
assert.deepEqual(step(target,'after restore, before writing'),step(source,'pending order remains private'))
assert.equal(step(target,'restored clean').from,source.id)
add('independent comparisons',{ids:[control,pointer,release,browser,source,target].map(v=>v.id),failure:[control,pointer,release].map(d=>{
  const row=step(d,'stopped after 500')
  return {mode:d.mode,drift:row.mismatch.length,held:row.held,newPublic:step(d,'after 500').zh.marked}
}),browserReadbacks:browser.steps.filter(x=>x.out.unchanged===true).length,sourceAndTargetMatch:true})
const coldRuns=[]
for(const [name,d] of docs)if(name.startsWith('independent-')&&d.complete===false&&d.end){
  const db=new DatabaseSync(databaseFile({id:d.id,dir:resolve(root,'.local',d.id)}),{readOnly:true})
  try{
    const row=db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'independent_%' AND type='trigger'").get()
    assert.equal(row.n,0)
    coldRuns.push({name,testTriggers:row.n})
  }finally{db.close()}
}
add('aborted runs',coldRuns)
const finalScopes={}
for(const [name,row] of Object.entries(doc('scope.json').versions)){
  const here=name==='4D'?root:resolve(root,name==='4B'?'../chia-lin-4b-astro':'../chia-lin-4d1-astro')
  const active=row.rows.filter(r=>r.owner)
  const stale=[]
  const actual=active.map(r=>{
    const f=read(resolve(here,r.path),'utf8')
    if(sha(f)!==r.sha256)stale.push(r.path)
    return {...r,lines:f.split(/\r?\n/).filter(l=>l.trim()).length}
  })
  const lines=filtered=>sum(filtered,x=>x.lines)
  finalScopes[name]={site:lines(actual),highRisk:lines(actual.filter(r=>r.category==='highRisk')),
    exceptMix:lines(actual.filter(r=>!r.path.startsWith('public/mix/'))),changedAfterScope:stale}
}
add('active nonblank lines using recorded classifications',finalScopes)
const rights=choose(/^security-rights-full/),tokens=choose(/^security-version-http-/),forms=choose(/^security-version-forms-/),conflict=choose(/^security-version-browser-/)
assert.ok(rights.originalDraftUnchanged&&tokens.untouchedNewsDraft&&rights.cases.length===7&&tokens.rows.length===7)
assert.ok(forms.cases.length===7&&forms.cases.every(c=>c.publishedUnchanged)&&forms.locks.winnerPreserved)
assert.ok(conflict.errors.length===0)
const all=rights.cases.flatMap(x=>x.checks)
for(const row of tokens.rows){
  assert.deepEqual(row.concurrent.map(c=>c[0]).sort(),[200,409])
  assert.deepEqual(row.published,row.restarted)
  assert.ok(row.ok&&row.afterRefusals.every(c=>!c.draftVisible)&&row.afterDiscard.every(c=>!c.draftVisible))
}
const login=choose(/^security-login-/),gate=choose(/^security-gate-/),topics=choose(/^security-rights-topics-/)
assert.ok(gate.disabled.every(c=>c.status===403))
add('approval roles, versions and reboot',{roles:all.length,readbacks:all.filter(r=>r.unchanged).length,
  refusals:count(tokens.rows.flatMap(x=>x.refusals.map(r=>r[1]))),raceAndRestart:tokens.rows.length,forms:forms.cases.length,
  browserEvents:conflict.steps.length,loginEvents:login.events.length,gate:gate.disabled.length,topics:topics.actions.length})
const fault={}
for(const k of ['publish','post','partial','parallel','url','pending','newsrace']){
  const d=choose(new RegExp('^model-'+k+'-'))
  const last=d.steps.find(x=>x.phase==='offline final')?.result
  if(last){
    assert.ok(!last.mismatches.length&&!last.held&&!last.edges&&!last.guards&&last.integrity==='ok')
    assert.deepEqual(d.conversion.before,d.conversion.after)
  }
  const statuses=d.steps.map(r=>r.result.status).filter(Boolean)
  fault[k]={id:d.id,steps:d.steps.length,statuses:count(statuses)}
}
add('project fault tests',fault)
const portable=doc('portable-final.json')
assert.deepEqual(portable.rebuilt,doc('portable-restore.json').rebuilt)
assert.deepEqual(portable.media,doc('portable-restore.json').media)
assert.ok(portable.rebuilt.blankD1AndR2&&portable.rebuilt.schemaAndRowsIdentical&&portable.rebuilt.r2ReopenedAndReadAll&&portable.corruptSqlAndIncompleteManifestRejected)
assert.equal(sum(Object.values(portable.rebuilt.totals),x=>x.selections),319)
const sort=choose(/^sort-.*\/results\.json/)
assert.ok(sort.steps.filter(x=>x.lost===1).length===2)
const code=doc('codes.json')
assert.ok(code.ok&&code.steps.some(x=>x.info.unique&&x.info.drift===0))
const site=doc('browser/run.json'),integration=doc('integration/test.json'),quote=doc('inquiry-browser/browser.json')
const ui=choose(/^ui-full-/),large=choose(/^ui-large-/),privacy=choose(/^privacy-/),inquiry=choose(/^inquiry-full-/)
assert.ok(!quote.errors.length&&!quote.network.external&&!quote.network.contactFields&&quote.result==='通過')
assert.ok(site.ready&&!site.errors.length&&!site.failed.length&&site.checks.every(c=>c.pass)&&integration.complete)
assert.ok(!inquiry.blocked&&!inquiry.errors.length&&ui.checks.every(c=>c.ok)&&large.checks.every(c=>c.ok))
const seo=doc('seo.json'),restored=doc('restore-current.json')
assert.ok(seo.complete&&!seo.errors.length&&seo.sitemap===portable.preview.paths)
assert.ok(doc('perf/comparison.json').versusSecond.seo)
assert.equal(seo.build.build,doc('perf/build-current.json').build)
assert.ok(restored.controlSame&&restored.restartSame)
add('regressions',{steps:{sort:sort.steps.length,site:site.checks.length,integration:integration.checks.length,quote:quote.checks.length,
  pairs:quote.pairs.length,ui:ui.checks.length,large:large.checks.length,privacy:privacy.checks.length,inquiry:inquiry.steps.length},seo:count(seo.pages.map(p=>p.status)),
  sitemap:seo.sitemap,restore:portable.preview,media:portable.media.objects})
const perf=doc('perf/browser.json'),summary=doc('perf/summary.json')
assert.ok(perf.complete&&perf.finish===summary.finish)
for(const row of summary.rows)for(const version of ['current','previous']){
  const group=perf.visits.filter(v=>v.mode==='normal'&&v.key===row.key&&v.width===row.width&&v.version===version)
  assert.equal(group.length,3)
  const med=field=>group.map(v=>v[field]).sort((a,b)=>a-b)[1]
  for(const field of ['lcp','fcp','cls','ttfb','bytes','requests'])assert.equal(+med(field).toFixed(field==='cls'?5:1),row[version][field])
}
const images=doc('perf/images.json')
assert.ok(images.complete&&images.originals.length===portable.media.objects&&images.guard.every(v=>v.status===400))
add('local browser medians',{visits:perf.visits.length,groups:summary.rows.length*2,
  lcpSlower:summary.rows.filter(r=>r.current.lcp>r.previous.lcp).map(r=>[r.width,r.key,r.previous.lcp,r.current.lcp]),
  pixels:summary.pixels,originals:images.originals.length,banners:images.banners.length})
const measured=doc('reads.json'),cost=doc('cost.json')
assert.ok(measured.ok)
for(const journey of cost.journeys){
  const {probes}=measured.results.find(d=>d.mode===journey.mode)
  const seq=['home','list','detail','contact',journey.mode==='4d'?'lookup':'selected','quote']
  assert.equal(journey.queries,sum(seq,k=>probes[k].queries))
  assert.equal(journey.rows,sum(seq,k=>probes[k].read))
  assert.equal(0,sum(seq,k=>probes[k].written+probes[k].missing))
}
for(const row of cost.business){
  const {mode,n}=row
  const [build,maintain,upgrade]=cost.assumptions[mode].map(([a,b])=>a+b*n)
  const infra=mode==='wp'?5760*n+32*(n===1?49:n===10?149:249):1920*n
  const total=1000*(build+3*(maintain+upgrade))+n*(600+3*840)+3*infra
  assert.equal(row.threeYears,Math.round(total))
  assert.equal(row.contribution,192000*n-row.threeYears)
}
for(const row of cost.usage){
  const worker=37*row.visits
  assert.equal(worker,row.worker)
  assert.equal(row.visits*cost.journeys.find(r=>r.mode==='4d').rows,row.reads)
  assert.equal(row.cpu,8*worker)
  assert.equal(row.objects,Math.round(31*row.visits*row.originFraction))
  assert.equal(row.paidUSD,+(5+row.requestsUSD+row.cpuUSD+row.readsUSD+row.r2USD).toFixed(4))
}
const deltas=cost.business.filter(r=>r.mode==='4d').map(row=>{
  const delta=mode=>cost.business.find(x=>x.n===row.n&&x.mode===mode).threeYears-row.threeYears
  return {n:row.n,vsWP:delta('wp'),vsD1:delta('4d1'),vsB:delta('4b'),hoursPerSiteYearToEraseWPDelta:+(delta('wp')/(3000*row.n)).toFixed(3)}
})
add('cost arithmetic under assumptions',{journeys:cost.journeys,usageRows:cost.usage.length,businessRows:cost.business.length,deltas})
const cloud=doc('cloud-verified.json'),deps=doc('dependency-final.json')
assert.ok(cloud.production&&!cloud.previewUrls&&!cloud.workersDev&&cloud.http.outage.status===503&&cloud.http.blockedDev.status===403)
assert.deepEqual(deps.before.signatures,deps.after.signatures)
const raw=doc('deps-final.json')
add('cloud samples and dependency fixtures',{responses:Object.keys(cloud.http).length,dynamic:count(Object.values(cloud.http).map(r=>r.cache)),
  bindings:cloud.bindings,serverPaths:cloud.bundle.rootPathHits,assetPaths:cloud.assets.rootPathHits,reportedAdvisories:raw.metadata.vulnerabilities.total,
  fixtures:Object.keys(deps.after.signatures).length})
const versions={}
const here=resolve(root,'src')
const tree=base=>Object.fromEntries(fs.readdirSync(base,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).map(f=>{
  const p=resolve(f.parentPath,f.name);return [relative(base,p).replaceAll('\\','/'),sha(read(p))]
}))
const a=tree(here)
for(const [name,d] of docs)if(files[name].selected){
  const id=d.copy??d.id??d.lab
  if(!/^full-[a-f0-9]{8}-[a-f0-9]{3}$/.test(id))continue
  const base=resolve(root,'.local',id,'src')
  if(!fs.existsSync(base))continue
  const b=tree(base)
  versions[name]=[...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>a[k]!==b[k])
}
const evidence={start,end:new Date(),sources,counts:{files:Object.keys(files).length,json:docs.size,
  results:count(Object.values(files).filter(x=>x.result!==undefined).map(x=>x.result))},checks,srcChangedSinceSelectedRuns:versions,files}
const out=resolve(dir,'independent-check-'+start.valueOf()+'.json')
fs.writeFileSync(out,JSON.stringify(evidence,null,2)+'\n',{flag:'wx'})
console.log(basename(out),evidence.counts,versions)
