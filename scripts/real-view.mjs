import {endUser,origin} from './p6a-client.mjs'
import {material} from './real-data.mjs'
import {join,resolve} from 'node:path'
import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import sharp from 'sharp'
const out=resolve(import.meta.dirname,'../evidence/private-preview')
const report={at:new Date(),steps:[],passed:false}
let step='gate'
try{
 const evidence=readdirSync(out).filter(x=>/-(deploy|resume)-\d+.json$/.test(x)).sort().at(-1)
 const live=JSON.parse(readFileSync(join(out,evidence)))
 assert(live.complete&&live.steps.some(x=>x.name==='protected'&&x.value===16)&&live.steps.some(x=>x.name==='preview 404'))
 step='Access'
 const {request}=await endUser(process.argv[2]==='login'?'interactive':false)
 const {objects}=material()
 const get=async(label,path,bytes=false)=>{
   step=label
   assert(new URL(path,origin).origin===origin)
   const res=await request(path)
   const body=Buffer.from(await res.arrayBuffer())
   const noindex=res.headers.get('x-robots-tag')?.includes('noindex')||false
   report.steps.push({label,http:res.status,noindex,bytes:body.length,type:res.headers.get('content-type')?.split(';')[0],inline:!res.headers.get('content-disposition')?.includes('attachment')})
   assert(res.status===200)
   if(!bytes)assert(noindex)
   return bytes?body:body.toString()
 }
 const home=await get('home','/')
 assert(home.includes('嘉林')&&!home.includes('合成商品測試目錄'))
 const list=await get('products','/products/')
 assert(list.includes('嘉林')&&list.includes('data-original='))
 for(const lang of ['zh','en']){
   const route='/api/catalogue.json?lang='+lang
   const a=JSON.parse(await get(lang,route))
   const local=await (await fetch('http://localhost:4799'+route,{redirect:'error'})).json()
   const expected=local.filter(p=>p.code!=='123456')
   const pick=rows=>rows.map(({code,title,url,photo})=>({code,title,url,photo}))
   report[lang]={count:a.length,withPhoto:a.filter(p=>p.photo).length,identical:JSON.stringify(pick(a))===JSON.stringify(pick(expected))}
   assert(a.length===175&&report[lang].identical&&report[lang].withPhoto===175)
   const detail=await get('detail-'+lang,a[0].url)
   assert(detail.includes(a[0].code)&&detail.includes(a[0].photo))
   if(lang==='zh'){
     const o=objects.find(o=>a[0].photo==='/_emdash/api/media/file/'+o.key)
     assert(o&&(await get('original',a[0].photo,true)).equals(o.bytes))
     const variant='/_image?'+new URLSearchParams({href:a[0].photo,w:'240',q:'85',f:'webp',fit:'scale-down'})
     const img=await sharp(await get('card',variant,true)).metadata()
     report.thumb={format:img.format,width:img.width}
     report.transformed=img.format==='webp'&&img.width<=240
   }
 }
 await get('admin-login','/_emdash/admin/login')
 const urls=s=>Array.from(s.matchAll(/<img\b[^>]*?\ssrc="([^"]+)"/g),m=>m[1].replaceAll('&amp;','&'))
 const hero=urls(home).filter(x=>x.startsWith('/_image?')).slice(0,5)
 const cards=urls(list).filter(x=>x.startsWith('/_image?')).slice(0,12)
 assert(hero.length===5&&cards.length===12)
 const logo=await get('identity','/mix/common/identity.png',true)
 assert(logo.equals(readFileSync(resolve(import.meta.dirname,'../public/mix/common/identity.png'))))
 for(const [i,path] of [...hero,...cards].entries()){
   const img=await sharp(await get('render-'+(i+1),path,true)).metadata()
   assert(img.format==='webp'&&img.width>0&&report.steps.at(-1).inline&&report.steps.at(-1).type==='image/webp')
 }
 report.checked={banners:hero.length,cards:cards.length}
 report.passed=report.transformed===true
}catch(e){report.failed=step;report.line=e.stack?.match(/real-view\.mjs:\d+/)?.[0];process.exitCode=1}
writeFileSync(join(out,'view-'+Date.now()+'.json'),JSON.stringify(report,null,2),{flag:'wx'})
console.log(report)
