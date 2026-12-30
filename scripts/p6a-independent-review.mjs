// Crosscheck the recorded trial. Do not run any remote client or open live test accounts.
import {readFileSync,readdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import {dig,bytes,json,path,save,verify} from './p6a-independent-pack.mjs'
const id='p6a-7CEoue'
const report={at:new Date(),node:process.version,source:dig(readFileSync(import.meta.filename)),scope:'Local cross-checks and arithmetic. No account validation, real transfer, deployment, external communication or billing.',inputs:{}}
const ev=name=>{
  const b=bytes('evidence',name)
  report.inputs[name]=dig(b)
  return JSON.parse(b)
}
const source=name=>dig(bytes('scripts',name+'.mjs'))
const six=file=>ev('6a/'+file)
const scan=(folder,pattern,accept)=>{
  const filenames=readdirSync(path('evidence/6a',folder),{recursive:true}).map(s=>s.replaceAll('\\','/')).filter(k=>pattern.test(k))
  return filenames.map(name=>({name,body:json('evidence/6a',folder,name)})).filter(r=>accept(r.body))
}
const pack=verify(id).result
assert(pack.builderMatchesWorkspace)
const build=six('build-'+id+'.json')
assert.equal(pack.staged,build.staged)
const hashes=Object.fromEntries(Object.entries(pack.profiles).map(([k,v])=>[k,v.output]))
report.build={id,staged:pack.staged,hashes,changedFromInitial:pack.deltaFromFirst}
const boot=six('independent/boot-aqyQRY-'+id+'.json')
assert(boot.complete&&boot.outside===0&&boot.source===source('p6a-independent-boot')&&boot.meter===source('p6a-independent-meter'))
assert.deepEqual(boot.pack.profiles,pack.profiles)
const old=six('independent/boot-PeYWRK-p6a-giefQS.json')
assert(old.complete&&old.source===boot.source&&old.meter===boot.meter)
const tests=Object.fromEntries(boot.runs.map(t=>[t.key,t.steps]))
assert.equal(tests.nonSetup.length,15)
assert(tests.nonSetup.every(s=>s.status===403&&!s.counts.objects&&!s.d.attempts&&s.noStore&&s.noindex))
assert(old.runs.find(t=>t.key==='home').steps[0].d.attempts>1000)
assert.equal(tests.postFirst[0].d.attempts,1011)
assert(tests.postCeiling[0].status===500&&tests.postCeiling[0].counts.tables===82)
const match=six('independent/lookup-hTIc7s-'+id+'.json')
assert(match.complete&&match.source===source('p6a-independent-query')&&!match.network)
assert.equal(match.queryFile,dig(bytes('.local',id,'chia-lin-5-astro/src/site/catalogue.ts')))
assert.deepEqual(match.before.map(r=>r.resultHash),match.after.map(r=>r.resultHash))
report.independent={nonSetup:tests.nonSetup.length,coldStatus:tests.status[1].d,postFirst:tests.postFirst[0].d.attempts,
  queryRead:match.before.map((r,i)=>[r.expectedRows,r.read,match.after[i].read])}
const cli=scan('a',/^cli-\d+\.json$/,j=>j.ok&&!j.selfTest&&j.profiles.length===2&&j.profiles.every(p=>p.outputSHA256===hashes[p.phase]))
assert(cli.length)
const a=six('a/'+cli.at(-1).name)
assert.equal(a.checkerSHA256,source('p6a-cli'))
assert.deepEqual(a.flags,['deploy','--prebuilt','--dry-run','--no-provision'])
for(const p of a.profiles){
  assert.equal(p.sourceSHA256,pack.staged)
  assert(!p.deployAuthorized&&!p.workersDev&&!p.previewUrls&&!p.logpush&&!p.observabilityEnabled&&!p.triggers.length)
  assert.equal(p.negativeTests.length,6)
  assert(p.cli.dryRunCompleted&&p.cli.exit===0&&p.robotsDisallowAll&&p.noindexStatic)
}
report.A={file:cli.at(-1).name,tool:a.version,phases:a.profiles.map(p=>p.phase),flags:a.flags}
const oldB=six('b/mock.json'),b=six('b/mock-live-classifier.json')
assert.equal(report.inputs['6a/b/mock.json'],'e0a8828e4c982e88384f202850d944be1e04f8b940fb2fabd659dc4b13fbd5cc')
assert.deepEqual(b.syntheticResult,oldB.syntheticResult)
assert.deepEqual(b.rejectedResponseCases,oldB.rejectedResponseCases)
assert.equal(b.checkerSHA256,source('p6a-ingress'))
assert.equal(b.testSHA256,dig(bytes('evidence/6a/b/ingress.test.mjs')))
assert.equal(b.networkAttempts,0)
assert.equal(b.syntheticResult.controlPlaneVerified,false)
assert.equal(b.stoppedAtInjectedSuccessOnEveryRoute,b.syntheticResult.rows.length)
// Only classify in-memory fixtures. A response shape alone cannot establish edge enforcement.
const {checkIngress}=await import('./p6a-ingress.mjs')
const testConfig={origin:'https://chia-lin-trial-p6a.mock-runner.workers.dev',team:'mock-team.cloudflareaccess.com',aud:'a'.repeat(64),asset:'/_astro/canary.js'}
const diagnostics=[]
for(const name of ['branded','default-disabled','not-branded','site-session','access-session','wrong-path','no-ray','unexpected-success']){
  const mock=await checkIngress(testConfig,href=>{
    const u=new URL(href),edge={server:['cloudflare'],'cf-ray':['0123456789abcdef-TPE']}
    if(u.pathname===(name==='wrong-path'?'/':'/_emdash/api/auth/dev-bypass')){
      if(name==='site-session')edge['set-cookie']=['__Host-chia-5=mock']
      if(name==='access-session')edge['set-cookie']=['CF_Authorization=mock']
      if(name==='no-ray')delete edge['cf-ray']
      return {status:name==='unexpected-success'?200:403,headers:edge,confirmedBrandedBlock:name!=='not-branded',hasBody:true}
    }
    const params=new URLSearchParams({kid:testConfig.aud,redirect_url:u.pathname+u.search})
    return {status:302,hasBody:false,headers:{...edge,'cache-control':['private, no-store'],
      location:['https://'+testConfig.team+'/cdn-cgi/access/login/'+u.hostname+'?'+params]}}
  },{gateDiagnostics:name!=='default-disabled'})
  assert.equal(mock.stopped,name!=='branded')
  assert.equal(mock.edgeBlocks??0,name==='branded'?1:0)
  if(name==='branded')assert.equal(mock.accessChallenges,39)
  diagnostics.push({name,stopped:mock.stopped,accessChallenges:mock.accessChallenges,edgeBlocks:mock.edgeBlocks??0})
}
report.B={fakeRoutes:b.syntheticResult.rows.length,negativeResponses:b.rejectedResponseCases.length,invalidConfigurations:b.invalidConfigurations,
  classifier:b.checkerSHA256,diagnostics,realAccess:false}
const c=six('c/db-dRdInc.json')
assert(c.complete&&!c.outbound&&c.artifacts.bootstrap!==hashes.bootstrap)
for(const [file,sum] of Object.entries(c.files))assert.equal(dig(bytes(file)),sum)
const seed=json('cms/seed.json')
seed.meta.name='合成型錄'
seed.settings.title='合成型錄'
assert.deepEqual(seed,json('.local',id,'chia-lin-5-astro/cms/seed.json'))
for(const r of c.runs)assert(r.writes.fault[0]===500&&r.writes.retainedLocks===1&&r.writes.publicBothLanguagesChanged&&r.writes.blocked[0]===409)
report.C={artifacts:'Phase 5 only',faults:c.runs.map(r=>r.writes.fault[1]),schemaFields:c.ddl.fields}
const expected=six('d/projection.json')
const d=six('d/test.json')
for(const [f,sum] of Object.entries(d.hashes))assert.equal(dig(bytes('scripts',f)),sum)
for(const [f,sum] of Object.entries(expected.inputs))assert.equal(dig(bytes('evidence/5',f)),sum)
const met=ev('5/production-full-1bf81748-a11/summary.json').metrics
const prior=ev('5/monitor-cost.json')
const sum=values=>values.reduce((a,b)=>a+b,0)
const days=30,loops=24*4
const baseline=['home','list','detail','contact','lookup','quote']
const imageReads=sum(prior.images.map(i=>sum(i.totals)/i.samples))
const images=sum(prior.images.map(i=>sum(i.count)/i.samples))
const visits=baseline.length+images,reads=sum(baseline.map(key=>met[key].read))+imageReads
const sql=sum(baseline.map(key=>met[key].queries))+images
const probes=['home','index','contact']
const fixed=loops*probes.length,fixedReads=loops*(prior.audit.reads+sum(probes.map(k=>met[k].read)))
const scenarios=expected.scenarios.map(sample=>{
  const n=sample.tripsPerDay,requests=n*visits+fixed,dailyRead=n*reads+fixedReads
  assert.equal(requests,sample.workerPerDay)
  assert.equal(dailyRead,sample.d1ReadPerDay)
  const paid=cpu=>+(5+.30*Math.max(0,requests*days/1e6-10)+.02*Math.max(0,cpu*requests*days/1e6-30)).toFixed(6)
  assert.equal(paid(5),sample.workersPaidUSD30d.mean5ms)
  assert.equal(paid(25),sample.workersPaidUSD30d.mean25ms)
  return {n,requests,dailyRead,paid5:paid(5),paid25:paid(25)}
})
report.D={mockTests:d.passed.length,basedOn:'P5 local',visits,reads,sql,fixed,fixedReads,scenarios,
  at3000ExtraWorkerHeadroom:1e5-scenarios.at(-1).requests,at3000ExtraReads:5e6-scenarios.at(-1).dailyRead}
const parseLab=state=>{
  const j=six('p6a-lab-'+state+'.json')
  assert(j.complete&&j.restrictedBeforeSetup&&j.trial===id&&!j.outside&&j.source===source('p6a-lab'))
  assert.equal(j.seedSource,source('p6a-data'))
  assert.deepEqual(j.hashes,hashes)
  assert.deepEqual(j.live,c.runs[1].seed.totals)
  assert.equal(j.accepted,4)
  assert(j.withdrawn&&j.steps.filter(s=>s.label==='withdrawn object'&&s.status===404).length===6)
  return j
}
const raw=parseLab('yZrd9Q'),meter=parseLab('EnRUaf'),forms=parseLab('8l7D22')
assert(!raw.meter&&meter.meter&&!forms.meter)
assert.equal(meter.meterSHA256,source('p6a-local-meter'))
assert.equal(forms.forms.runner,source('p6a-forms'))
assert(forms.forms.cases.length===4&&forms.forms.simulatedGate&&!forms.forms.network&&!forms.forms.denials)
const tuples=lab=>lab.steps.map(s=>[s.phase,s.label,s.status])
assert.deepEqual(tuples(raw),tuples(meter))
assert.deepEqual(tuples(raw),tuples(forms))
const first=meter.steps.find(s=>s.label==='GET /setup/status'&&s.status===200)
const cold=tests.status[1].d
for(const [field,k] of [['attempts','calls'],['results','queries'],['read','read'],['written','written']])assert.equal(cold[field],first.d1[k])
const sixLabels=['/','/products/','/drug/trial-product-001/','/contact/','lookup zh','preview zh']
const sixCalls=sixLabels.map(label=>meter.steps.find(x=>x.label===label&&x.status===200).d1)
const all=meter.steps.map(x=>x.d1)
const totals=rows=>Object.fromEntries(['calls','queries','read','written','missing'].map(k=>[k,sum(rows.map(r=>r[k]))]))
const measures=totals(all)
const storage={}
for(const s of meter.steps)for(const [k,v] of Object.entries(s.operations))storage[k]=(storage[k]||0)+v
report.integration={localLabs:[raw.state,meter.state,forms.state],alignedRequests:raw.steps.length,forms:forms.forms.cases.length,
  measuredHTTP:measures,storage,seedOutsideHTTP:meter.seed,firstSixWithoutImages:totals(sixCalls),selected:sixLabels.map((key,i)=>[key,sixCalls[i].read,sixCalls[i].written]),
  httpAndSeedOnly:{read:measures.read+meter.seed.read,written:measures.written+meter.seed.written}}
const fronts=scan('e',/^front-[\w]+\/results\.json$/,j=>j.tag===id&&j.complete&&j.seo)
if(fronts.length){
  const filename=fronts.at(-1).name,e=six('e/'+filename)
  assert.deepEqual(e.artifacts,hashes)
  assert(e.source===pack.staged&&!e.outbound&&!e.errors.length&&!e.boundary.denied&&!e.boundary.websockets)
  assert(e.seo.pages===475&&e.seo.reciprocal===466&&e.actions.length===18)
  assert(e.samples.length===36&&e.samples.every(s=>!s.overflow&&!s.broken.length&&s.robots.includes('noindex')))
  for(const [name,sum] of Object.entries(e.scripts))assert.equal(source(name),sum)
  for(const m of e.medians){
    const rows=e.samples.filter(s=>s.width===m.width&&s.label===m.label)
    assert.equal(rows.length,3)
    for(const k of ['ttfb','bytes','lcp','cls','images'])assert.equal(rows.map(r=>r[k]).sort((a,b)=>a-b)[1],m[k])
  }
  report.E={filename,seo:e.seo.pages,samples:e.samples.length,actions:e.actions.length,medians:e.medians.length,maxMedianCLS:Math.max(...e.medians.map(r=>r.cls)),list:e.medians.filter(r=>r.label==='list')}
}
const admins=scan('f',/^\d+\/run\.json$/,j=>j.trial===id&&j.complete&&j.mode==='--check-link')
if(admins.length){
  const filename=admins.at(-1).name,f=six('f/'+filename)
  assert.equal(f.script,source('p6a-admin'))
  assert.deepEqual(f.hashes,hashes)
  const lab=parseLab(f.lab.slice(8))
  assert(!f.network.blocked&&!f.network.pageErrors&&!f.network.errors.length&&!f.network.bridge)
  assert.equal(f.checks.find(c=>c.name.includes('centre covered')).value,false)
  const edits=f.checks.filter(c=>c.name.endsWith(' restored'))
  const clicks=f.checks.filter(c=>c.name.includes('click next and previous'))
  assert(edits.length===7&&clicks.length===3&&[...edits,...clicks].every(c=>c.value))
  assert(f.checks.filter(c=>c.name.startsWith('packaged ')).every(c=>c.value.hittable&&!c.value.hits.length))
  assert(f.screens.every(r=>r.overflow===0))
  report.F={filename,lab:lab.state,edits:edits.length,clicks:clicks.map(c=>c.name),checks:f.checks.length,screens:f.screens.length}
}
const gRuns=scan('g',/^run-[\w]+\.json$/,j=>j.finished&&j.sameDayVerified)
const chosen=gRuns.find(r=>r.body.input.build===id)??gRuns.at(-1)
const g=six('g/'+chosen.name)
const lab=six(g.input.state+'.json')
assert(lab.complete&&lab.trial===g.input.build)
assert.equal(g.input.trialSHA256,dig(bytes('evidence/6a','build-'+g.input.build+'.json')))
assert.equal(g.input.runner,source('p6a-backup'))
for(const [file,sum] of Object.entries(g.input.tools))assert.equal(source(file),sum)
assert.deepEqual(g.input.outputs,lab.hashes)
assert.deepEqual(g.source,g.recovery.readback)
assert.equal(g.recovery.summary.manifestSHA256,g.transfer.summary.manifestSHA256)
assert(g.rejected.length===10&&!g.transfer.sessionCopied&&!g.recovery.sessionCopied&&!g.transfer.switched&&!g.recovery.switched)
for(const name of ['users','credentials','chia_inquiry','chia_inquiry_limit','siteSetup'])assert.equal(g.transfer.readback[name],0)
const timings=six('g/counts-v4akta.json')
assert.equal(timings.monitorSource,source('p5-monitor'))
assert.equal(timings.acquire,source('p5-acquire'))
const base=[6+52/6+4*2+3,10+52/4+4*3+5]
const plus=(hours,minutes)=>hours.map((v,i)=>+(v+365*minutes[i]/60).toFixed(2))
assert.deepEqual(timings.yearlyHours.manualDaily,plus(base,[2,4]))
assert.deepEqual(timings.yearlyHours.dailyManualPlus5MinFreeze,plus(base,[7,9]))
report.G={file:chosen.name,build:g.input.build,trialMatch:g.input.build===id,source:g.input.state,refused:g.rejected.length,
  objects:g.recovery.summary.objects,bytes:g.recovery.summary.bytes,minimumFixedDelaySeconds:timings.modelOnly.requests*.32,
  timingModel:'Legacy sTOgI7 counts, arithmetic only',
  dailyManualHours:plus(base,[2,4]),dailyManualWithFiveMinuteFreezeHours:plus(base,[7,9])}
report.missingTrialRunsEFG=['E','F','G'].filter(k=>!report[k]||(k==='G'&&!report.G.trialMatch))
assert.deepEqual(report.missingTrialRunsEFG,[])
report.cloudAccepted=false
report.complete=true
const name='review-'+id+'-'+Date.now()
save(name,report)
console.log(name,JSON.stringify({integration:report.integration,front:report.E,admin:report.F,restore:report.G,missingEFG:report.missingTrialRunsEFG},null,2))
