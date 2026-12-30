import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import {resolve,basename} from 'node:path'
const root=resolve(import.meta.dirname,'..')
assert.equal(basename(root),'chia-lin-5-astro')
const dest=resolve(root,'evidence/4d')
const h=s=>createHash('sha256').update(s).digest('hex')
function tree(dir,names=['']) {
 const rows=[]
 const visit=k=>{
   const path=resolve(dir,k),stat=fs.lstatSync(path)
   if (stat.isDirectory()) for(const item of fs.readdirSync(path).sort())visit(k?k+'/'+item:item)
   else {assert(stat.isFile(),'unexpected link');rows.push([k,stat.size,h(fs.readFileSync(path))])}
 }
 for(const name of names) visit(name)
 return {count:rows.length,hash:h(JSON.stringify(rows))}
}
const paths=['src','public','cms','scripts','fixtures','package.json','package-lock.json','tsconfig.json','astro.config.mjs','cloudflare.config.ts']
const base=resolve(root,'../chia-lin-4b-astro'), prior=resolve(root,'../chia-lin-4d1-astro')
const evidence=dir=>tree(dir,[...paths,'evidence','.local/prepared',...fs.readdirSync(dir).filter(k=>k.endsWith('.md')).sort()])
const frozen={original:evidence(base),previous:evidence(prior),previousBackup:tree(resolve(prior,'.local/backup-4b/interactive')),
  archive:tree(resolve(root,'.local/backup-4b/interactive'))}
const originalData=tree(resolve(base,'.local/db/interactive'))
const manifest=JSON.parse(fs.readFileSync(resolve(root,'evidence/4d1/backup-4b.json')))
assert.equal(frozen.archive.hash,manifest.sha256PathSizeContentManifest.before)
assert.deepEqual(frozen.previousBackup,frozen.archive)
const before=resolve(dest,'sources-initial.json')
const result={at:new Date(),frozen,originalData,sameAsSnapshot:originalData.hash===frozen.archive.hash,current:tree(root,paths)}
if(!fs.existsSync(before))fs.writeFileSync(before,JSON.stringify(result,null,2),{flag:'wx'})
else {
 const prior=JSON.parse(fs.readFileSync(before))
 assert.deepEqual(frozen,prior.frozen)
 result.sourceDataUnchanged=originalData.hash===prior.originalData.hash
 fs.writeFileSync(resolve(dest,'sources-final.json'),JSON.stringify(result,null,2))
}
console.log(result)
