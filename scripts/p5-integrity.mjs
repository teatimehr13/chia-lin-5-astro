import {createHash} from 'node:crypto'
import {strict as assert} from 'node:assert'
import {resolve, basename} from 'node:path'
import fs from 'node:fs'

const here=resolve(import.meta.dirname,'..'), previous=resolve(here,'../chia-lin-4d-astro')
assert.equal(basename(here),'chia-lin-5-astro')
const code=['src','scripts','public','cms','fixtures','astro.config.mjs','cloudflare.config.ts','tsconfig.json','package-lock.json','package.json']
function summarize(root, names) {
  const hash=createHash('sha256')
  let files=0, bytes=0
  function record(path) {
    if (path==='scripts/p5-integrity.mjs') return
    const file=resolve(root,path)
    const stat=fs.lstatSync(file)
    if (stat.isDirectory()) return fs.readdirSync(file).sort().forEach(key=>record(path+'/'+key))
    assert.ok(stat.isFile())
    const buf=fs.readFileSync(file)
    files++
    bytes+=buf.length
    hash.update(JSON.stringify([path,buf.length])).update(buf)
  }
  names.forEach(record)
  return {files,bytes,sha256:hash.digest('hex')}
}
const src={
  code:summarize(previous,code),
  evidence:summarize(previous,['evidence',...fs.readdirSync(previous).filter(x=>x.endsWith('.md')).sort()]),
  studio:summarize(previous,['.local/db','.local/studio.json','.local/active.json']),
  archived:summarize(previous,['.local/backup-4b'])
}
const dist=resolve(here,'evidence/5'), first=resolve(dist,'origin.json')
const now={at:new Date(),src,copy:summarize(here,code),archived:summarize(here,['.local/backup-4b'])}
assert.deepEqual(src.archived,now.archived)
const initial=!fs.existsSync(first)
if(initial)assert.deepEqual(src.code,now.copy)
else {
  const before=JSON.parse(fs.readFileSync(first))
  for(const key of ['code','evidence','archived'])assert.deepEqual(src[key],before.src[key])
  // A running editor's Miniflare trace store is not a stopped backup. Keep
  // its real aggregate, flag drift, and require independent byte-for-byte
  // matches for the catalogue (incl. WAL) and every media file and index.
  const match=src.studio.sha256===before.src.studio.sha256
  const meta=JSON.parse(fs.readFileSync(resolve(previous,'.local/active.json')))
  assert.equal(meta.port,4699)
  assert.equal(meta.id,'full-404d91c3-c0f')
  const origin=resolve(previous,'.local/db',meta.id,'v3')
  const lab='full-6e76a7f2-3a6',base=resolve(here,'.local',lab)
  const d1=summarize(origin,['d1']),r2=summarize(origin,['r2'])
  const saved=resolve(base,'snapshot')
  const dbFiles=parent=>fs.readdirSync(resolve(parent,'d1'),{recursive:true,withFileTypes:true})
    .filter(f=>f.isFile()).map(f=>'d1/'+f.parentPath.slice(resolve(parent,'d1').length+1).replaceAll('\\','/')+'/'+f.name).sort()
  const expected=dbFiles(origin)
  assert.deepEqual(d1,summarize(saved,expected))
  // Opening only the snapshot for the data and menu comparison created
  // two SQLite sidecars on that copy. The original database has neither.
  const key='d1/miniflare-D1DatabaseObject/53d90fee87478b5ee4cf4ca30c82f36e7c73408770d144f63418920485547a50.sqlite'
  const extra=dbFiles(saved).filter(p=>!expected.includes(p))
  for(const path of extra){
    assert(path===key+'-wal'||path===key+'-shm')
    assert.equal(fs.statSync(resolve(saved,path)).size,path.endsWith('-wal')?0:32768)
  }
  assert.deepEqual(r2,summarize(resolve(base,'.local/db',lab,'v3'),['r2']))
  const paths=['studio.json','active.json',...fs.readdirSync(resolve(previous,'.local/db'),{recursive:true}).map(s=>'db/'+s.replaceAll('\\','/'))]
  const changes=paths.filter(name=>{
    const s=fs.statSync(resolve(previous,'.local',name))
    return s.isFile()&&s.mtimeMs>Date.parse(before.at)
  })
  now.editor={sameWholeTree:match,sameD1AndR2:true,d1,r2,pid:meta.pid,port:meta.port,observedWritesSinceStart:changes,copyOnlySidecars:extra}
  assert.equal(src.studio.files,before.src.studio.files)
  if(!match)assert(changes.length>0&&changes.every(path=>/^db\/full-404d91c3-c0f\/v3\/observability\/miniflare-wobs-trace-store\/[a-f0-9]{64}\.sqlite(?:-wal|-shm)?$/.test(path)),
    'Unexpected changes outside the live trace store')
}
fs.writeFileSync(initial?first:resolve(dist,'integrity-'+Date.now()+'.json'),JSON.stringify(now,null,2),{flag:'wx'})
console.log(now)
