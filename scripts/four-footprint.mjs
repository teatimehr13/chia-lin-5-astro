import {readFileSync, readdirSync, existsSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
const root=resolve(import.meta.dirname,'..')
const old=resolve(root,'../chia-lin-astro-site')
const files=(base,dir)=>readdirSync(resolve(base,dir),{recursive:true,withFileTypes:true})
  .filter(f=>f.isFile()&&/\.(?:[cm]?[tj]sx?|astro|css)$/.test(f.name))
  .map(f=>(f.parentPath+'/'+f.name).slice(base.length+1).replaceAll('\\','/'))
const body=(dir,name)=>existsSync(resolve(dir,name))?readFileSync(resolve(dir,name),'utf8'):''
const lines=text=>text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)
function changes(a,b){
  const prev=new Uint32Array(b.length+1)
  for(const left of a){
    let diagonal=0
    for(let j=1;j<=b.length;j++){
      const saved=prev[j]
      prev[j]=left===b[j-1]?diagonal+1:Math.max(saved,prev[j-1])
      diagonal=saved
    }
  }
  const same=prev[b.length]
  return [b.length-same,a.length-same]
}
const groups={
  '雙語':/^src\/locale\//,
  '排序':/^(src\/sorting|src\/pages\/(api\/)?catalog-order)/,
  '消息分類':/^(src\/topics|src\/site\/News)/,
  '圖片':/^(src\/images|public\/mix\/(pictures|product|about|area|briefing|scenery|services|products)\.js)/,
  '選單':/^(src\/navigation|src\/site\/Header|public\/mix\/navigation)/,
  '視覺示範':/^(src\/visual|scripts\/visual4b-install)/,
  '權限及後台共用':/^src\/(approval|admin2a|site\/admin|middleware)/,
  '開發輔助':/^scripts\/(?:four-lab|four-migrate|four-snapshot|nav4b-seed|perf4b-index|image4b-static)/,
  '測試及量測':/^scripts\//
}
const report={source:'../chia-lin-astro-site',modules:{},files:[]}
const digest=createHash('sha256')
for(const file of [...new Set(['astro.config.mjs','cloudflare.config.ts',...['src','public/mix','scripts','cms'].flatMap(d=>[...files(root,d),...files(old,d)])])].sort()){
  const a=body(old,file),b=body(root,file)
  if(!file.startsWith('scripts/'))digest.update(file).update(b)
  if(a===b)continue
  const [added,removed]=changes(lines(a),lines(b))
  if(!added&&!removed)continue
  const group=Object.entries(groups).find(([,re])=>re.test(file))?.[0]??'資料查詢、路由、模板與其他整合'
  const row=report.modules[group]??={files:0,added:0,removed:0}
  row.files++;row.added+=added;row.removed+=removed
  report.files.push({group,file,added,removed})
}
report.digest=digest.digest('hex')
console.table(report.modules)
writeFileSync(resolve(root,'evidence/4b/footprint.json'),JSON.stringify(report,null,2))
