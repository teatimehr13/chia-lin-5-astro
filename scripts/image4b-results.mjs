import {readFile,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
const root='evidence/4b/images/'
const b=JSON.parse(await readFile(root+'browser.json','utf8'))
assert.ok(b.finish&&b.rows.length===44,'Wait for image4b-browser.mjs to finish successfully')
const names={home:'首頁',list:'列表',product:'223 商品',news:'消息列表',story:'消息內頁'}
const lines=['# Chrome 首批圖片流量及載入時間','',
  b.browser+'，'+b.run+'，'+b.start+' 至 '+b.finish+'。格式為原版 → 4B。時間單位為 ms。首頁及商品各三次中位數，消息一次。詳見 [量測方法](REPORT.md) 與 [原始數據](browser.json)。','',
  '| 寬度 | 頁面 | 圖片請求 | 圖片總傳輸 bytes | 降幅 | 全部請求 | FCP | LCP | load | CLS |',
  '|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|']
for(const width of [1440,390]) for(const [key,name] of Object.entries(names)){
  const sets=['before','after'].map(version=>b.rows.filter(r=>r.width===width&&r.version===version&&r.key===key))
  const median=field=>sets.map(rows=>rows.map(r=>r.initial[field]).sort((a,b)=>a-b)[Math.floor(rows.length/2)])
  const pair=field=>median(field).map(n=>n.toLocaleString('en-US',{maximumFractionDigits:4})).join(' → ')
  const [a,z]=median('networkBytes')
  lines.push('| '+[width,name,pair('imageRequests'),pair('networkBytes'),((1-z/a)*100).toFixed(1)+'%',
    ...['requests','fcp','lcp','load','cls'].map(pair)].join(' | ')+' |')
}
lines.push('','## 互動後的圖片總傳輸','')
for(const width of [1440,390])for(const key of ['home','product']){
  const visits=['before','after'].map(version=>b.rows.find(r=>r.width===width&&r.version===version&&r.key===key&&r.sample===0))
  lines.push('- '+width+' px '+names[key]+'，'+visits.map(v=>v.explored.imageRequests+' 次、'+v.explored.networkBytes.toLocaleString('en-US')+' bytes').join(' → '))
}
const text=lines.join('\n')+'\n'
await writeFile(root+'browser.md',text)
console.log(text)
