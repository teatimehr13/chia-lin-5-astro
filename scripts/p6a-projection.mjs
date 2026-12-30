// Price sensitivity only. Join isolated intervals, never treat zero rows as zero cost.
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import assert from 'node:assert/strict'
const root=resolve(import.meta.dirname,'../evidence/6a/cloud')
const load=name=>JSON.parse(readFileSync(join(root,name+'.json')))
const files={setup:'setup-metrics-1798600845181',front:'front-1798600764588',screens:'screens-1798600830801',
 forms:'forms-1798600819978',signin:'signin-1798600808945'}
const metrics=Object.fromEntries(Object.entries(files).map(([key,file])=>[key,load(file)]))
for(const v of Object.values(metrics)){
 assert(v.readOnly&&v.singleTarget&&v.worker.verified)
 assert(v.cpuFields.find(x=>x.name==='cpuTimeP50').unit==='microseconds')
 assert(v.time.cpu.reduce((n,x)=>n+x.requests,0)===v.usage.workers.requests)
}
const one=(list,at)=>{
 const found=list.filter(x=>x.at.slice(11,19)===at)
 assert.equal(found.length,1)
 return found[0]
}
const at=(k,t)=>{
 const time=metrics[k].time
 const w=one(time.cpu,t)
 assert(w.requests===1&&w.errors===0&&w.cpuTimeP50===w.cpuTimeP99)
 const {at:queryAt,...numbers}=one(time.d1,k==='screens'&&t==='03:02:35'?'03:02:36':t)
 return {at:w.at,queryAt,cpuMs:w.cpuTimeP50/1000,...numbers}
}
const front=t=>at('front','03:00:'+t)
const screens=t=>at('screens','03:02:'+t)
const paths={
 warm:[front(44),front(45),front(46)],
 desktop:[screens(35),screens(39),screens(42)],
 mobile:[screens(44),screens(46),screens(48)]
}
const common=[front(31),front(37),at('forms','03:01:00')]
const setupRows=metrics.setup.time.d1.filter(x=>x.at<'2026-12-30T02:47:30Z')
const sums=(list,fields)=>Object.fromEntries(fields.map(k=>[k,+list.reduce((n,r)=>n+r[k],0).toFixed(3)]))
const keys=['readQueries','writeQueries','rowsRead','rowsWritten']
const result={files,method:'Time alignment on isolated seconds with one Worker invocation. No URL dimension. Retain measured and assumed portions separately.',
 setupFirst:sums(setupRows,keys),paths,common,assumptions:{monitor:{requests:288,reads:49248,queries:2208},extraImages:23,perImage:{readAssumption:2,queries:1,r2Get:1}},trips:{}}
for(const [label,set] of Object.entries(paths)){
  const trip=sums([...set,...common],[...keys,'cpuMs'])
  const base=trip.rowsRead
  const daily=[]
  for(const visits of [100,500,1000,3000]){
    const reads=visits*(base+46)+49248
    daily.push({visits,bareWorker:6*visits+288,worker:29*visits+288,queries:(trip.readQueries+23)*visits+2208,
      bareReads:visits*base+49248,estimatedReads:reads,estimatedReadShare:+(reads/50000).toFixed(3),
      withOneSearch:reads+255*visits,estimatedR2B30d:23*visits*30,
      cpuWithoutImagesOrMonitoring30dMs:Math.round(30*visits*trip.cpuMs)})
  }
  result.trips[label]={trip,daily}
}
const file='projection-'+Date.now()+'.json'
writeFileSync(join(root,file),JSON.stringify(result,null,2)+'\n',{flag:'wx'})
console.log(file,result.setupFirst,Object.entries(result.trips).map(([k,v])=>[k,v.trip,v.daily[3]]))
