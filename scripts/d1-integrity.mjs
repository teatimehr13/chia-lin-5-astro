import fs from 'node:fs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {resolve,relative} from 'node:path'
const root=resolve(import.meta.dirname,'..')
const prior=resolve(root,'../chia-lin-4b-astro')
const output=resolve(root,'evidence/4d1')
const list=(cwd,dir)=>{
 const full=resolve(cwd,dir)
 if(fs.statSync(full).isFile())return [dir]
 return fs.readdirSync(full,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>relative(cwd,resolve(e.parentPath,e.name)).replaceAll('\\','/')).sort()
}
function hashAll(base,files){
 const h=createHash('sha256')
 for(const file of files)h.update(file+'\0').update(fs.readFileSync(resolve(base,file))).update('\0')
 return {files:files.length,sha256:h.digest('hex')}
}
const group=['src','public','cms','scripts','fixtures','package.json','package-lock.json','tsconfig.json','astro.config.mjs','cloudflare.config.ts']
const evidence=['evidence','.local/prepared','PHASE-4B-REPORT.md','PHASE-4B-INDEPENDENT.md','PHASE-4C-AUDIT.md','PHASE-4C-INDEPENDENT.md','README.md']
const source={
 original:hashAll(prior,group.flatMap(d=>list(prior,d))),
 frozen:hashAll(prior,evidence.flatMap(d=>list(prior,d))),
 probes:hashAll(prior,fs.readdirSync(resolve(prior,'.local/4c'),{withFileTypes:true}).filter(f=>f.isFile()).map(f=>'.local/4c/'+f.name).sort())
}
const out=resolve(output,'original-files.json')
if(!fs.existsSync(out))fs.writeFileSync(out,JSON.stringify({start:new Date(),source},null,2),{flag:'wx'})
const baseline=JSON.parse(fs.readFileSync(out))
assert.deepEqual(baseline.source,source)
const build=hashAll(root,group.filter(n=>n!=='scripts'&&n!=='fixtures').flatMap(d=>list(root,d)))
console.log({source,build})
fs.writeFileSync(resolve(output,'verification.json'),JSON.stringify({start:baseline.start,verified:new Date(),source,unchanged:true,build},null,2))
