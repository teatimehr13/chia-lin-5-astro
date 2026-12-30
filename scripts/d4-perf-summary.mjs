import {read,save,out} from './d4-perf-build.mjs'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import sharp from 'sharp'
const data=read('browser')
const seo=read('seo'),tree=read('tree')
assert.ok(data.complete&&tree.complete&&seo.complete)
assert.equal(data.current.build,seo.build.build)
for(const version of ['previous','current']){
  assert.equal(data[version].source,data[version].original)
  assert.equal(data[version].build,read('build-'+version).build)
}
const median=values=>values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)]
const summarize=rows=>{
  assert.equal(rows.length,3)
  const metrics=['lcp','cls','fcp','ttfb','requests','bytes','fonts','fontBytes','images','imageBytes']
  for(const row of rows)if(row.times){
    const css=row.times.filter(t=>t.path.endsWith('.css'))
    row.styles=css.length
    row.cssEnd=Math.max(...css.map(t=>t.end))
    const hero=row.times.find(t=>t.path===row.paints.at(-1).src)
    if(hero){
      row.imageStart=hero.at
      row.imageDuration=hero.end-hero.at
      row.renderDelay=row.lcp-hero.end
    }
  }
  return Object.fromEntries([...metrics,'styles','cssEnd','imageStart','imageDuration','renderDelay']
    .filter(k=>rows.every(r=>Number.isFinite(r[k])))
    .map(k=>[k,+median(rows.map(r=>r[k])).toFixed(k==='cls'?5:1)]))
}
const summary={previous:data.previous,current:data.current,start:data.start,finish:data.finish,browser:data.browser,rows:[],replay:[],pixels:[]}
for(const width of [1440,390])for(const key of ['home','list','detail','category','news','contact','missing']){
  const selected=r=>r.width===width&&r.key===key
  const select=mode=>data.visits.filter(v=>selected(v)&&v.mode===mode)
  const row={width,key}
  for(const version of ['previous','current'])row[version]=summarize(select('normal').filter(v=>v.version===version))
  row.maxShift=Math.max(...select('normal').filter(v=>v.version==='current').map(r=>r.cls))
  assert.ok(row.maxShift<0.1)
  assert.ok(row.current.fontBytes<510000)
  if(width===390&&['list','category'].includes(key))assert.ok(row.current.imageBytes<row.previous.imageBytes)
  summary.rows.push(row)
  if(select('control').length)summary.replay.push({key,control:summarize(select('control')),replay:summarize(select('replay'))})
  if(['home','list','detail'].includes(key)){
    const [a,b]=await Promise.all(['previous','current'].map(version=>sharp(resolve(out,version+'-'+key+'-'+width+'.png')).removeAlpha().raw().toBuffer()))
    assert.equal(a.length,b.length)
    let changed=0
    for(let i=0;i<a.length;i+=3)if([0,1,2].some(c=>Math.abs(a[i+c]-b[i+c])>5))changed++
    summary.pixels.push({key,width,changed,of:a.length/3})
  }
}
console.table(summary.rows.map(r=>({key:r.key,width:r.width,previous:r.previous.lcp,current:r.current.lcp,bytes:r.current.bytes,fontBytes:r.current.fontBytes,imageBytes:r.current.imageBytes,maxShift:+r.maxShift.toFixed(5),cls:r.current.cls})))
console.log(summary.replay,summary.pixels)
save('summary',summary)
