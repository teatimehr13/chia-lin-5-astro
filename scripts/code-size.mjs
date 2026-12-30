import {existsSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
const current=resolve(import.meta.dirname,'..')
const previous=resolve(current,'../chia-lin-2a-astro')
const files=root=>['astro.config.mjs','cloudflare.config.ts',...['src','scripts','fixtures','cms'].flatMap(dir=>
  readdirSync(resolve(root,dir),{recursive:true}).map(k=>dir+'/'+k.replaceAll('\\','/'))
  .filter(k=>/\.(ts|css|astro|mjs)$/.test(k)))]
const lines=(root,file)=>{
  if(!existsSync(resolve(root,file)))return []
  return readFileSync(resolve(root,file),'utf8').split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
}
// Count changed lines by longest common subsequence, ignoring whitespace-only lines.
function compare(a,b) {
  let row=new Uint32Array(b.length+1)
  for(const text of a) {
    const prev=row
    row=new Uint32Array(b.length+1)
    b.forEach((other,i)=>{row[i+1]=text===other?prev[i]+1:Math.max(prev[i+1],row[i])})
  }
  const common=row.at(-1)
  return {before:a.length,now:b.length,added:b.length-common,removed:a.length-common,net:b.length-a.length}
}
const counts={},items=[]
for(const file of new Set([...files(current),...files(previous)])){
  const group=file.startsWith('src/site/')||file.startsWith('src/pages/')||file.startsWith('src/inquiry/')?'site':
    /^scripts\/|\.test\./.test(file)?'test-or-data':file.startsWith('src/admin2a/')?'editor':file.startsWith('src/approval/')||file==='src/middleware.ts'?'permissions':file.startsWith('src/catalog/')||file.startsWith('src/components/')||file.startsWith('src/styles/')?'catalogue':'platform'
  const changes=compare(lines(previous,file),lines(current,file))
  if(changes.added||changes.removed)items.push({file,group,...changes})
  const stat=counts[group]??={}
  for(const [k,v] of Object.entries(changes))stat[k]=(stat[k]??0)+v
}
// The new front end also reuses the supplied WordPress MIX styles and scripts.
const base=resolve(current,'../.studio-backups/chia-pilot-run/site/wp-content/themes/chia-lin/assets/mix')
for(const file of readdirSync(resolve(current,'public/mix'),{recursive:true}).filter(f=>/\.(js|css)$/.test(f))){
  const group=file.endsWith('js')?'browserJS':'browserCSS'
  const changes=compare(lines(base,file),lines(current,'public/mix/'+file))
  items.push({file:'public/mix/'+file.replaceAll('\\','/'),group,...changes})
  const stat=counts[group]??={}
  for(const [k,v] of Object.entries(changes))stat[k]=(stat[k]??0)+v
}
console.table(counts)
writeFileSync('evidence/code-size.json',JSON.stringify({counts,items},null,2))
