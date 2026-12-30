// Record later source changes without claiming the binary is identical.
import {read,save} from './d4-perf-build.mjs'
import {root} from './runtime.mjs'
import {readFileSync,readdirSync} from 'node:fs'
import {resolve,relative} from 'node:path'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const hash=b=>createHash('sha256').update(b).digest('hex')
const files=dir=>new Map(['src','public'].flatMap(folder=>readdirSync(resolve(dir,folder),{recursive:true,withFileTypes:true})
  .filter(file=>file.isFile()).map(file=>{
    const path=resolve(file.parentPath,file.name)
    return [relative(dir,path).replaceAll('\\','/'),hash(readFileSync(path))]
  })))
const data={checked:new Date()}
for(const version of ['previous','current']){
  const {id,build}=read('build-'+version)
  assert.match(id,/^full-[a-f0-9]{8}-[a-f0-9]{3}$/)
  const copy=resolve(root,'.local',id),source=version==='current'?root:resolve(root,'../chia-lin-4d-astro')
  const lab=files(copy),now=files(source)
  const changes=Array.from(new Set([...lab.keys(),...now.keys()])).filter(k=>lab.get(k)!==now.get(k))
  const noChange=changes.filter(p=>/^public\/|^src\/(?:images|pages|site|catalog)\//.test(p))
  assert.deepEqual(noChange,[])
  data[version]={id,build,files:lab.size,changes:changes.map(path=>({path,measured:lab.get(path),source:now.get(path)}))}
}
save('parity',data)
console.log('Templates, images, page entrypoints and assets match',data.checked)
