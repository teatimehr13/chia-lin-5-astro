import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,readdirSync,existsSync} from 'node:fs'
import {resolve,relative} from 'node:path'
const root=resolve(import.meta.dirname,'..'),source=resolve(root,'../chia-lin-4b-astro')
const names=['astro.config.mjs','cloudflare.config.ts',...['src','public/mix','scripts','cms','fixtures'].flatMap(dir=>
  readdirSync(resolve(root,dir),{recursive:true,withFileTypes:true}).filter(n=>n.isFile()&&/\.(?:[cm]?[tj]sx?|astro|css)$/.test(n.name))
  .map(n=>relative(root,resolve(n.parentPath,n.name)).replaceAll('\\','/')))].sort()
const rows=[]
for(const path of names){
  const file=resolve(source,path)
  const a=existsSync(file)?readFileSync(file,'utf8'):'', b=readFileSync(resolve(root,path),'utf8')
  if(a===b)continue
  const length=s=>s.split(/\r?\n/).filter(line=>line.trim()).length
  const kind=path.startsWith('scripts/')||path.endsWith('.test.mjs')?'tools':path.startsWith('src/admin2a/')?'admin':
    path.startsWith('public/')||path.startsWith('src/inquiry/')?'selection':/catalogue|catalog\/snapshot|site\/content|approval\/reference/.test(path)?'reference':'integration'
  rows.push({path,kind,before:length(a),after:length(b),net:length(b)-length(a),sha256:createHash('sha256').update(b).digest('hex')})
}
const groups={}
for(const {kind,before,after,net} of rows){
 const g=groups[kind]??={files:0,before:0,after:0,net:0}
 g.files++;g.before+=before;g.after+=after;g.net+=net
}
console.table(rows.map(({sha256,...r})=>r))
console.log(groups)
writeFileSync(resolve(root,'evidence/4d1/scope.json'),JSON.stringify({utc:new Date(),groups,rows},null,2))
