// 離線重算。只讀 Phase 5 統計，拒收缺頁、相異版本或已漂移的基準數。
import assert from 'node:assert/strict'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {roles} from '../src/images/pictures.ts'

const root = resolve(import.meta.dirname,'..')
const inputs = {}
function read(file) {
  const data = readFileSync(resolve(root,'evidence/5',file))
  inputs[file] = createHash('sha256').update(data).digest('hex')
  return JSON.parse(data)
}
const monitor = read('monitor-cost.json')
const site = read('production-full-1bf81748-a11/summary.json')
const browser = read('front-final/browser.json')
const contact = read('inquiry-cost.json')
const backup = read('acquire-full-9fe294f4-e2f.json')
const admin = read('independent-blank-full-ba1f93cc-912.json')
const media = read('media-1798590943234/upload.json')
assert(site.complete && monitor.localOnly && browser.complete && backup.ok && admin.complete && media.browserUpload)
assert.deepEqual(site.source,monitor.source)
assert.deepEqual(monitor.contactExtra,contact.first)
assert.equal(site.id,monitor.id)
assert.deepEqual(site.errors,[])
const tasks = ['home','list','detail','contact','lookup','quote']
const pages = tasks.slice(0,4)
const visits = browser.visits.filter(v=>v.version==='current' && pages.includes(v.key))
const unique = new Set()
const samples = {}
for (const v of visits) {
  const target = samples[v.width+'-'+v.round] ??= {pages:[],nonTransformResources:0,transforms:0}
  target.pages.push(v.key)
  assert.equal(v.errors.length,0)
  const transforms = v.times.filter(t=>t.path.startsWith('/_image?'))
  const m = monitor.images.find(i=>i.key===v.key)
  assert(m.count.every(count=>count===transforms.length))
  for (const t of transforms) {
    const params = new URLSearchParams(t.path.slice(8))
    assert(params.has('href') && params.has('w') && params.get('fit')==='scale-down')
    for (const k of ['q','f']) params.delete(k)
    params.sort()
    unique.add(params.toString())
  }
  target.transforms += transforms.length
  target.nonTransformResources += v.times.length-transforms.length
}
assert.equal(Object.keys(samples).length,6)
for (const s of Object.values(samples)) {
  assert.deepEqual(s.pages,pages)
  assert.equal(s.transforms,23)
  assert.equal(s.nonTransformResources,75)
}
const sum = (list,key)=>list.reduce((n,x)=>n+site.metrics[x][key],0)
const parts = tasks.map(key=>{
  const {read,queries,written,missing} = site.metrics[key]
  assert.equal(missing,0)
  const sample = monitor.images.find(i=>i.key===key)
  const images = sample ? Math.max(...sample.count) : 0
  const imageReads = sample ? Math.max(...sample.totals) : 0
  return {key,read,queries,written,images,imageReads}
})
const total = key=>parts.reduce((n,x)=>n+x[key],0)
const trip = {requests:tasks.length+total('images'),queries:total('queries')+total('images'),
  reads:total('read')+total('imageReads'),imageRows:total('imageReads'),count:total('images')}
assert.deepEqual(trip,monitor.trip)
assert.equal(total('written'),0)
const probePaths = ['home','index','contact']
const probes = {requests:96*probePaths.length,reads:96*(sum(probePaths,'read')+monitor.audit.reads),
  queries:96*(sum(probePaths,'queries')+1),writes:96*(sum(probePaths,'written')+monitor.audit.writes)}
assert.equal(probes.reads,monitor.probesPerDay.d1ReadsExcludingAudit+monitor.probesPerDay.auditReadsAtSampleVolume)
assert.equal(probes.requests,monitor.probesPerDay.requests)
const {sql,lists,gets,summary:{objects,bytes}} = backup.complete
assert.equal(objects,gets)
const fronts = new Set(Object.values(roles).flatMap(r=>r.widths))
assert.equal(fronts.size,monitor.variants)
const images = {observedFrontCombinations:unique.size,frontGrid:objects*fronts.size,frontAndPickerGrid:objects*(fronts.size+4)}
const mb = 1e6
const over = (n,included)=>Math.max(0,n-included)/mb
function workerUSD(count,ms) {
  return +(5+over(count,10*mb)*.30+over(count*ms,30*mb)*.02).toFixed(6)
}
const scenarios = [100,500,1000,3000].map(n=>{
  const workers = trip.requests*n+probes.requests
  const reads = trip.reads*n+probes.reads
  const r2B = n*trip.count*30
  const writeProxy = n*contact.first.written
  return {
    tripsPerDay:n,workerPerDay:workers,sqlPerDay:trip.queries*n+probes.queries,d1ReadPerDay:reads,
    simulatedD1WritePerDay:total('written')*n+probes.writes,
    freeWorkerPct:workers/1000,freeD1ReadPct:reads/50000,
    workersPaidUSD30d:{mean5ms:workerUSD(workers*30,5),mean25ms:workerUSD(workers*30,25)},
    sensitivity:{
      allResourcesHitWorkerPerDay:workers+75*n,
      r2B30d:r2B,r2B30dIfAllTransformsThrow:2*r2B,r2B30dWithDailyBackup:r2B+30*gets,
      contactExtraPerDay:{count:n,queries:n*contact.first.statements,read:n*contact.first.read,written:writeProxy},
      oneKvWritePerTripPerDay:n,oneKvReadPerInvocationPerDay:workers,
      costlyGalleryReadPerDay:reads+n*(monitor.allowed.max*trip.count-trip.imageRows),
    },
  }
})
assert.deepEqual(scenarios.map(r=>r.workerPerDay),[3188,14788,29288,87288])
assert.deepEqual(scenarios.map(r=>r.d1ReadPerDay),[167548,640748,1232248,3598248])
function cap(fraction) {
  return {worker:Math.floor((1e5*fraction-probes.requests)/trip.requests),d1Read:Math.floor((5e6*fraction-probes.reads)/trip.reads)}
}
const adminSample = admin.steps.filter(s=>s.status===200 && (
  s.active==='free' && ['/auth/passkey/options','/auth/passkey/verify','/content/products/:id/publish'].includes(s.route)
  || s.active==='paid' && s.method==='PUT' && s.route==='/content/products/:id'))
assert.equal(adminSample.length,4)
const evidence = {
  kind:'Phase 5 local reanalysis + arithmetic scenarios only',inputs,parts,trip,probes,images,
  samples,adminSample,backupScenario30d:{sqlCalls:sql*30,r2A:lists*30,r2B:gets*30,objects,bytes},
  caps:{at70pct:cap(.7),at90pct:cap(.9),at100pct:cap(1)},scenarios,
  cloudMeasurements:null,kvMeasurements:null,r2Measurements:null,imagesBilling:null,adminCosts:null,
}
const out = resolve(root,'evidence/6a/d')
mkdirSync(out,{recursive:true})
writeFileSync(resolve(out,'projection.json'),JSON.stringify(evidence,null,2)+'\n')
console.log(JSON.stringify({trip,probes,images,caps:evidence.caps,scenarios},null,2))
