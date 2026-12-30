// Keep 4D's file boundaries fixed to make the maintenance comparison reproducible.
// A line count includes comments. It does not estimate cost or audit security.
import fs from 'node:fs'
import {resolve,relative,basename} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const root=resolve(import.meta.dirname,'..')
assert.equal(basename(root),'chia-lin-5-astro')
const previous=JSON.parse(fs.readFileSync(resolve(root,'../chia-lin-4d-astro/evidence/4d/scope.json'))).versions['4D']
const old=previous.rows.filter(r=>r.owner)
const map=new Map(previous.rows.map(r=>[r.path,r]))
const total=rows=>({files:rows.length,lines:rows.reduce((n,r)=>n+r.lines,0)})
const admin=/^src\/(?:admin2a\/|site\/admin\.mjs|locale\/admin\.|topics\/admin\.)/
const inventory=files=>({site:total(files),admin:total(files.filter(r=>r.category==='highRisk'&&admin.test(r.path))),
  presentation:total(files.filter(r=>r.category==='presentation')),other:total(files.filter(r=>r.category!=='presentation'))})
const files=folders=>folders.flatMap(folder=>fs.readdirSync(resolve(root,folder),{recursive:true,withFileTypes:true}).filter(d=>d.isFile()).map(d=>relative(root,resolve(d.parentPath,d.name)).replaceAll('\\','/')))
function row(path){
  const buf=fs.readFileSync(resolve(root,path))
  return {path,lines:buf.toString().split('\n').filter(line=>line.trim()).length,sha256:createHash('sha256').update(buf).digest('hex')}
}
const source=[...files(['src','public/mix','cms']).filter(p=>/\.(ts|tsx|mjs|js|astro|css)$/.test(p)),'astro.config.mjs','cloudflare.config.ts'].sort()
const paths=source.filter(p=>map.has(p)?!!map.get(p).owner:!p.endsWith('.test.mjs'))
const now=paths.map(path=>({...row(path),category:map.get(path)?.category??(/(\.astro$|^public\/mix\/)/.test(path)?'presentation':'newIntegration')}))
assert.equal(total(old).lines,12221)
const additions=now.filter(r=>!map.has(r.path))
const changes=now.filter(r=>map.has(r.path)&&map.get(r.path).sha256!==r.sha256).map(r=>({...r,delta:r.lines-map.get(r.path).lines}))
const removed=old.filter(r=>!paths.includes(r.path))
const ddl=files(['src','cms']).filter(p=>p.endsWith('.sql')).sort().map(row)
const tools=files(['scripts','ops']).filter(p=>/^(?:scripts\/p5-|ops\/)/.test(p)&&/\.(?:mjs|js|ts|ps1|sh)$/.test(p)).sort().map(row)
const report={at:new Date(),previous:inventory(old),current:inventory(now),delta:total(now).lines-total(old).lines,
 additions,removed,changes,ddl,phase5ToolsIncludingTests:total(tools),tools,files:now}
fs.writeFileSync(resolve(root,'evidence/5/scope.json'),JSON.stringify(report,null,2)+'\n')
const {previous:before,current,delta,phase5ToolsIncludingTests}=report
console.log({before,current,delta,phase5ToolsIncludingTests,added:additions.map(r=>r.path),removed:removed.length,changed:changes.length})

