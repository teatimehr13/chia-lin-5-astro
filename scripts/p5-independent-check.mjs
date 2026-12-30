// Recompute current release fingerprints and reconcile counts without
// contacting a service. Keep earlier runs in the record; a passed row in an
// obsolete or incomplete run never implies an entire suite passed.
import fs from 'node:fs'
import {resolve,relative} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {root} from './runtime.mjs'
import {fingerprint} from './d1-independent.mjs'
import {recheck} from './p5-cloud-check.mjs'
import {release} from './p5-backup.mjs'
import {approvalSQL} from '../src/images/access.ts'
const ev=resolve(root,'evidence/5')
const names=fs.readdirSync(ev)
const sha=value=>createHash('sha256').update(value).digest('hex')
const file=f=>sha(fs.readFileSync(resolve(root,f)))
const inventory={}
const read=f=>{
  const bytes=fs.readFileSync(resolve(ev,f));inventory[f]=sha(bytes)
  return JSON.parse(bytes)
}
const latest=(pattern,ok=o=>o.complete===true)=>{
  const candidates=names.filter(n=>pattern.test(n)).map(n=>({n,r:read(n)})).filter(({r})=>ok(r)).sort((a,b)=>Date.parse(b.r.ended??b.r.end??b.r.at)-Date.parse(a.r.ended??a.r.end??a.r.at))
  assert(candidates.length,pattern.source)
  const {n,r}=candidates[0]
  return {name:n,...r}
}
const stamp={...fingerprint(root),config:file('astro.config.mjs'),cloud:file('cloudflare.config.ts'),lock:file('package-lock.json')}
const version=release()
const report={started:new Date(),node:process.version,version,stamp,proofs:{},sourceDelta:{},runs:[],inventory,complete:false}
const path=resolve(ev,'independent-review-'+Date.now()+'.json')
const save=()=>fs.writeFileSync(path,JSON.stringify(report,null,2)+'\n')
const files=base=>['src','public'].flatMap(dir=>fs.readdirSync(resolve(base,dir),{recursive:true,withFileTypes:true})
  .filter(f=>f.isFile()).map(f=>relative(base,resolve(f.parentPath,f.name)).replaceAll('\\','/')))
const rootFiles=Object.fromEntries(files(root).map(f=>[f,file(f)]))
function diff(id){
  assert.match(id,/^full-[0-9a-f]{8}-[0-9a-f]{3}$/)
  if(id in report.sourceDelta)return report.sourceDelta[id]
  const base=resolve(root,'.local',id)
  const all=new Set([...files(base),...Object.keys(rootFiles)])
  const changed=[...all].filter(f=>!fs.existsSync(resolve(base,f))||sha(fs.readFileSync(resolve(base,f)))!==rootFiles[f])
  report.sourceDelta[id]=changed
  return changed
}
const dep=latest(/^auth-deps-\d+\.json$/,d=>d.lockSha256===stamp.lock)
assert.equal(dep.metadata.vulnerabilities.total,0)
const modules=Object.values(JSON.parse(fs.readFileSync(resolve(root,'package-lock.json'))).packages)
report.proofs.dependencies={proof:dep.name,deps:dep.metadata.dependencies.total,reported:dep.metadata.vulnerabilities.total,
  deprecated:modules.filter(p=>p.deprecated).length}
assert.equal(report.proofs.dependencies.deprecated,dep.deprecated.length)
const auth=latest(/^independent-auth-full-.+\.json$/)
assert(auth.recovery.nativeLoginUI&&auth.servers.every(x=>x.stopped))
report.proofs.auth={proof:auth.name,minutes:(Date.parse(auth.end)-Date.parse(auth.start))/60000,operations:auth.events.length,
  policy:auth.policy.length,anonymous:auth.anonymous.rejected.length,issuedMs:auth.recovery.issuedMs,stopped:auth.servers.length}
for(const id of [auth.copy,auth.recovery.copy,auth.standard.copy])diff(id)
const profiles={}
for(const name of ['free','bootstrap','paid','index','recovery']){
  const info=read('cloud-'+name+'.json')
  const scan=recheck(root,info.id)
  assert.equal(scan.outputSHA256,info.outputSHA256)
  assert.equal(info.sourceSHA256,scan.sourceSHA256)
  assert(!info.deployAuthorized&&!info.workersDev&&!info.previewUrls)
  profiles[name]={id:info.id,phase:info.phase,source:scan.sourceSHA256,output:scan.outputSHA256,files:info.bundle.files+info.assets.files+2,
    bundleBytes:info.bundle.bytes,assets:info.assets.files,assetBytes:info.assets.bytes,transport:info.transport}
}
assert.equal(new Set(Object.values(profiles).map(p=>p.source)).size,1)
report.proofs.profiles=profiles
const cli=read('cli-dry.json')
assert(cli.ok&&cli.profiles.length===5)
report.proofs.cli={version:cli.version,mode:cli.mode,checked:[]}
for(const row of cli.profiles){
  const profile=profiles[row.label]
  assert(row.exit===0&&row.id===profile.id&&row.outputSHA256===profile.output)
  const entries=fs.readdirSync(resolve(root,'.local',row.id,'prebuilt/.cloudflare/output/v1/workers/default/assets'),{recursive:true,withFileTypes:true})
  assert.equal(entries.filter(f=>f.isFile()).length,profile.assets)
  report.proofs.cli.checked.push({label:row.label,files:profile.assets,dirs:entries.filter(e=>e.isDirectory()).length,exit:row.exit})
}
for(const name of ['free','index']){
  const d=latest(/^delivery-full-.+\.json$/,o=>o.ok&&o.artifact===profiles[name].id)
  assert(!d.errors.length&&d.outputSHA256===profiles[name].output)
  report.proofs[name+'Delivery']={proof:d.name,steps:d.steps.length,simulated:d.providers}
}
const blank=latest(/^independent-blank-full-.+\.json$/)
for(const [key,value] of Object.entries(blank.profiles))assert.equal(value.sha,profiles[key].output)
report.proofs.blank={proof:blank.name,requests:blank.steps.length,egress:blank.outside}
const fault=latest(/^independent-fault-full-.+\.json$/)
assert.deepEqual(diff(fault.id),[])
const next=fault.checks.find(c=>c.operation==='new target')
assert.deepEqual(diff(next.id),[])
report.proofs.fault={proof:fault.name,target:next.id,sourceRetained:fault.checks.at(-1).sourceHeld===1,verified:next.verified}
const race=latest(/^lock-race-\d+\.json$/)
assert(race.trials.find(t=>!t.guarded).draftRefersToDeleted)
assert.deepEqual(race.trials.find(t=>t.guarded).concurrent.map(a=>a[0]).sort(),[200,409])
report.proofs.race={proof:race.name,sameVersion:race.trials.every(t=>t.files.src.sha256===stamp.src.sha256)}
report.proofs.locks=[]
for(const key of ['after','before','stop','backup']){
  const row=latest(new RegExp('^lock-'+key+'-full-.+\\.json$'))
  report.proofs.locks.push({key,proof:row.name,source:row.source,diff:diff(row.source)})
}
const media=names.filter(n=>/^media-\d+$/.test(n)&&fs.existsSync(resolve(ev,n,'upload.json'))).reverse()
 .map(n=>({n,...read(n+'/upload.json')})).find(v=>v.finish&&v.errors.length===0&&v.authenticatedOriginalAndThumbnail&&v.identicalOriginal)
assert.deepEqual(diff(media.run),[])
report.proofs.media={proof:media.n,variants:media.variants.length,published:media.published.length,etag304:media.etag304}
const acquisition=latest(/^acquire-full-.+\.json$/,x=>x.ok&&x.complete?.passes===2)
const {sql,lists,gets,requests,summary:acquired}=acquisition.complete
assert.equal(sql+lists+gets,requests)
assert.equal(gets,acquired.objects)
assert(fs.readFileSync(resolve(root,'scripts/p5-acquire.mjs'),'utf8').includes('?per_page=100'))
report.proofs.acquire={proof:acquisition.name,sql,lists,gets,requests,rejected:acquisition.rejected.length}
const archives=latest(/^backup-full-.+\.json$/,x=>x.complete&&x.recovery.release===version&&x.transfer.release===version)
const native=latest(/^backup-native-full-.+\.json$/,x=>x.complete&&x.release===version)
assert([archives.imported,archives.restored,...native.tests].every(r=>!r.sessionCopied))
assert(native.tests.every(r=>r.unexpectedIndexRefused&&r.publicDriftRefused&&r.srcDriftRefused))
for(const key of ['objects','bytes','ordered','revisions','pending','menuItems','fields'])assert.equal(archives.transfer.summary[key],acquired[key])
report.proofs.backup={proof:archives.name,native:native.name,installations:native.tests.length,checks:archives.checks.length,
  hiddenAccounts:archives.transfer.summary.accounts,storedKeys:archives.recovery.summary.passkeys,
  transferBatches:archives.imported.batches,restoreBatches:archives.restored.batches,objects:acquired.objects,bytes:acquired.bytes}
assert.deepEqual(diff(archives.source),[])
const browser=read('front/browser.json'),summary=read('front/summary.json'),tree=read('front/tree.json')
const seo=latest(/^independent-seo-full-.+\.json$/)
assert.equal(seo.outputSHA256,profiles.index.output)
assert.equal(seo.compared,sha(JSON.stringify(read('front/seo.json'))))
assert(browser.complete&&tree.complete&&browser.visits.length===84&&tree.errors.length===0)
const front={baseline:browser.current.id,tree:tree.id,treeHTTP:tree.pages.length,treeBrowser:tree.checks.length,
  seo:seo.name,indexable:seo.indexable,links:seo.peerLinks,status:seo.status,measurements:browser.visits.length,groups:summary.rows.length,
  bytesDown:0,lcpRegressed:0,maxCls:Math.max(...browser.visits.filter(x=>x.version==='current').map(v=>v.cls)),medians:[]}
for(const id of [front.baseline,front.tree])diff(id)
for(const {width,key,previous,current} of summary.rows){
  const group={width,key}
  for(const [version,expected] of Object.entries({previous,current})){
    const visits=browser.visits.filter(v=>v.version===version&&v.width===width&&v.key===key)
    assert(visits.length===3&&visits.every(v=>!v.errors.length))
    group[version]={}
    for(const k of ['lcp','bytes','fontBytes','imageBytes','cls']){
      const value=visits.map(v=>v[k]).sort((a,b)=>a-b)[1]
      assert(Math.abs(value-expected[k])<(k==='cls'?.000006:.51))
      group[version][k]=value
    }
  }
  if(group.current.bytes<group.previous.bytes)front.bytesDown++
  if(group.current.lcp>group.previous.lcp)front.lcpRegressed++
  front.medians.push(group)
}
report.proofs.front=front
const prod=read('monitor-cost.json'),prev=read('monitor-cost-before.json')
const basis=read('production-'+prod.id+'/summary.json')
assert(basis.complete&&!basis.errors.length)
assert.deepEqual(diff(prod.id),[])
assert.equal(prod.approvalSQLSHA256,sha(approvalSQL))
const aggregate=(keys,field)=>keys.reduce((n,k)=>n+basis.metrics[k][field],0)
const staticKeys=['home','list','detail','contact','lookup','quote']
assert.equal(prod.six.rows,aggregate(staticKeys,'read'))
assert.equal(prod.six.queries,aggregate(staticKeys,'queries'))
const peak=key=>prod.images.reduce((n,row)=>n+Math.max(...row[key]),0)
const count=peak('count'),img=peak('totals'),requestsPer=6+count,rows=prod.six.rows+img
assert.deepEqual(prod.trip,{requests:requestsPer,reads:rows,queries:prod.six.queries+count,imageRows:img,count})
for(const row of prod.scenarios){
  const worker=requestsPer*30*row.trips
  assert.equal(worker,row.monthlyWorker)
  const r2=count*30*row.trips
  assert.equal(r2,row.monthlyR2B)
  for(const cpu of [5,25]){
    const excess=(a,b,usd)=>Math.max(0,a-b)*usd/1e6
    const estimate=5+excess(worker,1e7,.30)+excess(worker*cpu,3e7,.02)+excess(rows*row.trips*30,25e9,.001)+Math.ceil(Math.max(0,r2-1e7)/1e6)*.36
    assert(Math.abs(estimate-row['paidUSD'+cpu+'ms'])<.000051)
  }
}
const watch=prod.probesPerDay
const withWatch=target=>Math.floor(Math.min((1e5*target-watch.requests)/requestsPer,(5e6*target-watch.d1ReadsExcludingAudit-96*prod.audit.reads)/rows))
const ops=latest(/^independent-ops-\d+\.json$/)
assert(ops.initializations.every(v=>v.accepted&&v.replayMatched))
report.proofs.monitor={proof:ops.name,sourceDrift:Object.keys(ops.source).filter(f=>file(f)!==ops.source[f]),groups:read('monitor-test.json').caseGroups.length,
  production:prod.id,previousRows:prev.trip.reads,readsBeforeImages:prod.six.rows,reads:rows,images:count,requests:requestsPer,unchargedCap:prod.withoutOtherTraffic,
  watch,capWithOnlyWatch:withWatch(1),at70PercentWithOnlyWatch:withWatch(.7),scenariosChecked:prod.scenarios.length}
const inquiry=latest(/^independent-inquiry-\d+\.json$/,x=>x.complete&&!x.archived&&x.source['submit.ts']===file('src/inquiry/submit.ts'))
const contact=read('inquiry-browser/run.json')
report.proofs.inquiry={proof:inquiry.name,groups:inquiry.checks.length,browser:contact.lab,delta:diff(contact.lab),checks:contact.checks.length}
const active=new Map(),all=new Set()
for(const folder of names.filter(n=>/^run-\d+$/.test(n))){
  const log=read(folder+'/results.json')
  const run={folder,accepted:[],earlierOrChanged:[],failed:[],running:[]}
  for(const row of log.tests){
    all.add(row.test)
    const matching=JSON.stringify(stamp)===JSON.stringify(row.before)
    if(!row.end){run.running.push(row.test);continue}
    if(!row.ok){run.failed.push(row.test);if(matching)active.delete(row.test);continue}
    if(row.stableInputs&&matching){
      run.accepted.push(row.test)
      active.set(row.test,folder)
    }else run.earlierOrChanged.push(row.test)
  }
  report.runs.push(run)
}
report.currentSuccessfulTests=Object.fromEntries(active)
report.missingCurrentTests=[...all].filter(k=>!active.has(k))
report.complete=true
report.finished=new Date()
save()
console.log(path.split(/[\\/]/).at(-1),Object.keys(inventory).length,report.missingCurrentTests,report.proofs.monitor,auth.name)
