// Recount stored observations, independently of the test runners. No DB access.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {root} from './runtime.mjs'
import {fingerprint} from './d1-independent.mjs'
const base=resolve(root,'evidence/4d1')
const results={time:new Date(),files:{},current:fingerprint(root)}
const file=name=>{
  const data=fs.readFileSync(resolve(base,name))
  results.files[name]=createHash('sha256').update(data).digest('hex')
  return data
}
const load=name=>JSON.parse(file(name+'.json'))
const prior=load('restore-control'),candidate=load('restore-current')
const baseline=load('backup-4b-restore')
assert.ok(prior.ok&&candidate.ok&&baseline.checks.interactive&&baseline.checks.prepared)
const plain=({pass,...sample})=>sample
for(const s of [...prior.samples,...candidate.samples])assert.deepEqual(plain(s),plain(candidate.samples[0]))
const {paths,documents,zh,en}=candidate.samples[0]
results.restore={paths,documents:Object.keys(documents).length,zh:zh.count,en:en.count,preparedDifferences:baseline.different}
const own=fs.readdirSync(base).filter(x=>/^independent-(split|product|supplement)-.+\.json$/.test(x))
results.independent=[]
for(const name of own){
  const data=load(name.slice(0,-5))
  const {kind,phase,id,complete}=data
  if(!complete)continue
  assert.deepEqual(data.files,fingerprint(resolve(root,'.local',id)))
  const changes=[]
  if(phase==='candidate'){
    for(const key of ['src','public']){
      const files=fs.readdirSync(resolve(root,key),{recursive:true,withFileTypes:true}).filter(x=>x.isFile())
      for(const f of files){
        const rel=resolve(f.parentPath,f.name).slice(root.length+1)
        if(!fs.readFileSync(resolve(root,rel)).equals(fs.readFileSync(resolve(root,'.local',id,rel))))changes.push(rel.replaceAll('\\','/'))
      }
    }
  }
  const test=name=>data.steps.find(x=>x.test===name).values
  if(kind==='split'){
    const start=test('public before')
    assert.equal(start.zh.index,zh.index)
    assert.equal(start.en.index,en.index)
    assert.deepEqual(test('public after failure'),test('public after restart'))
    assert.equal(test('ordered references at end').difference.length,phase==='candidate'?0:2)
  }
  if(kind==='product')file(name.replace('.json','.png'))
  if(kind==='supplement'){
    const late=test('all references staged, merge of final revision failed')
    assert.equal(late.publish[0],500)
    assert.deepEqual(test('restart without retry').restarted,late.after)
    assert.deepEqual(test('offline reference comparison').staged,test('offline reference comparison').links)
  }
  results.independent.push({kind,phase,id,changes})
}
const versions=load('version-http'),rights=load('rights'),control=load('rights-control')
const forms=load('version-forms'),browser=load('version-browser')
assert.ok([versions,rights,control,forms,browser].every(r=>r.complete))
assert.ok(versions.untouchedNewsDraft&&rights.originalDraftUnchanged)
const collections=versions.rows.map(row=>row.collection).sort()
assert.equal(new Set(collections).size,7)
for(const group of [rights,forms])assert.deepEqual(group.cases.map(row=>row.collection).sort(),collections)
for(const r of versions.rows){
  assert.equal(r.ok,true)
  assert.deepEqual(r.concurrent.map(x=>x[0]).sort(),[200,409])
  assert.deepEqual(r.published,r.restarted)
  assert.ok(r.afterRefusals.every(x=>!x.draftVisible))
}
for(const r of rights.cases){
  for(const k of ['live','draft','fields','status','scheduled'])assert.equal(r.initial[k],r.restored[k])
  for(const c of r.checks){
    if(c.role!=='admin'&&['/discard-draft','/publish','/unpublish','/schedule'].includes(c.action))
      assert.ok(c.status>=400&&c.unchanged)
  }
}
assert.ok(forms.cases.every(c=>c.publishedUnchanged&&c.status[0]===200))
assert.ok(forms.locks.winnerPreserved)
assert.deepEqual(browser.errors,[])
assert.ok(browser.steps[0].evidence.every(x=>x[1]===428))
assert.equal(control.fixed.reopened.scheduled,control.control.stillScheduled)
assert.ok(control.fixed.unlock.released&&!control.fixed.wrongTab.released&&control.fixed.contentUnchanged)
assert.equal(control.fixed.scheduled,null)
const access=rights.cases.flatMap(c=>c.checks)
const refusals=versions.rows.flatMap(r=>r.refusals)
results.verification={collections,access:access.length,verifiedUnchanged:access.filter(x=>x.unchanged).length,
  refusals:refusals.length,byStatus:Object.fromEntries([403,409,422,428].map(s=>[s,refusals.filter(x=>x[1]===s).length]))}
results.finalMismatch={}
for(const mode of ['publish','partial','parallel','post']){
  const ref=load('ref-'+mode)
  const get=phase=>ref.steps.find(x=>x.phase===phase).result
  const end=get('final audit')
  assert.deepEqual([end.integrity,end.held,end.injected],['ok',0,0])
  assert.equal(get('complete').offlineRecoveryRequired,end.mismatches.length>0)
  if(['partial','publish'].includes(mode))assert.deepEqual(get('after restart'),get('public baseline'))
  if(mode==='post')assert.deepEqual(get('incomplete snapshot unavailable').statuses,Array(7).fill(503))
  if(mode==='parallel')for(const race of ['concurrent reassignment and delete','two simultaneous publications'])
    assert.deepEqual(get(race).map(x=>x.status).sort(),[200,409])
  results.finalMismatch[mode]=end.mismatches.map(x=>x.key)
}
const stop=load('process-stop')
assert.equal(stop.events[1].data.held,1)
assert.equal(stop.events.at(-1).data.publicDigest,zh.index)
const race=load('codes')
assert.deepEqual(race.steps[2].info.race.map(x=>x[0]).sort(),[200,409])
assert.equal(race.steps[2].info.live,1)
assert.equal(race.steps[4].info.drift,0)
const confirmed=load('inquiry-full-d92773f9-856')
assert.ok(confirmed.complete&&!confirmed.errors.length&&!confirmed.blocked)
results.inquiry={steps:confirmed.steps.length,posts:confirmed.posts.length}
console.log(JSON.stringify({...results,files:Object.keys(results.files).length}))
fs.writeFileSync(resolve(base,'independent-crosscheck-'+Date.now()+'.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'})
