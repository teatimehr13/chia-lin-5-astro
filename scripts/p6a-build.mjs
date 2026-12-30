// Offline only. Create a disposable source tree, then run the Phase 5 builder twice.
// Never use the Phase 5 dry-run assets or an existing working database for a trial.
import {readFileSync as read, writeFileSync, mkdirSync, mkdtempSync, realpathSync, lstatSync} from 'node:fs'
import {dirname, join, resolve, basename} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
import inputs from '../ops/cloud-inputs.json' with {type:'json'}
import placeholder from '../ops/cloud-example.json' with {type:'json'}

const root=resolve(import.meta.dirname,'..')
const local=join(root,'.local')
const digest=b=>createHash('sha256').update(b).digest('hex')
const put=(name,b)=>{mkdirSync(dirname(name),{recursive:true});writeFileSync(name,b,{flag:'wx'})}
const json=b=>JSON.stringify(b,null,2)+'\n'
const image=/\.(?:svg|png|ico|jpg|webp)$/
const readInput=file=>{
  const p=resolve(root,file)
  assert(p.startsWith(root+'\\')&&lstatSync(p).isFile()&&realpathSync.native(p)===p)
  return read(p)
}
function change(s,from,to) {
  const replaced=s.replace(from,to)
  assert(s!==replaced,'Review the changed template before repackaging')
  return replaced
}

// Synthetic format fixtures. The pixel source is a deterministic calibration pattern.
// No customer photo is decoded, resized, copied or used as a reference.
export async function fixture(name) {
  const key=parseInt(digest(name).slice(0,6),16)
  if(name.endsWith('.svg'))return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 300"><path fill="#cee5df" d="M0 0h240v300H0z"/><circle cx="120" cy="144" r="72" fill="#568981"/><path d="M60 150h120" stroke="white" stroke-width="8"/></svg>')
  const width=Number(name.match(/-(\d+)\.webp$/)?.[1])||(/ico$/.test(name)?48:/identity/.test(name)?480:/png$/.test(name)?180:/mobile/.test(name)?768:1280)
  const height=Math.round(width*(/identity/.test(name)?.25:/mobile|island|picking/.test(name)?1.25:/\.(ico|png)$/.test(name)?1:.625))
  const pixels=Buffer.alloc(width*height*3)
  let n=key
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=3*(y*width+x),u=x/width,v=y/height
    n=(Math.imul(n,1664525)+1013904223)>>>0
    const noise=(n>>>28)-8
    const band=(u-.72)**2+(v-.5)**2<.08
    const bg=band?[59+key%40,138,133]:[198+Math.floor(23*u),218+Math.floor(17*v),211+Math.floor(18*v)]
    for(let k=0;k<3;k++)pixels[i+k]=bg[k]+noise
  }
  const raw=sharp(pixels,{raw:{width,height,channels:3}})
  if(name.endsWith('jpg'))return raw.jpeg({quality:82}).toBuffer()
  if(name.endsWith('webp'))return raw.webp({quality:81}).toBuffer()
  const png=await raw.png().toBuffer()
  if(!name.endsWith('ico'))return png
  const head=Buffer.alloc(22)
  head[2]=head[4]=head[10]=1;head[6]=width;head[7]=height;head[12]=32
  head.writeUInt32LE(png.length,14);head.writeUInt32LE(22,18)
  return Buffer.concat([head,png])
}

const generic={
  scenes:['briefing','family','consult','park','partners'].map((s,i)=>[s,'測試圖 '+(i+1)]),
  heading:'',summary:'',about_1:'',about_2:'',
  services:['stock','nutrition','sachets','lab'].map(art=>({art,title:'',eyebrow:'',summary:''})),
  regions:['北部','中部','南部'].map(region=>({region,short_zh:'',description_zh:'',city_zh:'',name_zh:''})),
  en:{about_heading:'Trial catalogue',products_summary:'Synthetic samples',contact_heading:'Private test',contact_summary:'No messages are sent.'}
}
function prepareText(file,s) {
  if(file==='src/site/paths.json')return json({products:[],categories:[],stories:[]})
  if(file==='cms/site-copy.json')return json(generic)
  if(file==='src/admin2a/editor.mjs'){
    s=change(s,"const list = location.pathname.match","const host = document.querySelector('[data-cl-list-review]')\n  const list = host && location.pathname.match")
    s=change(s,"document.body.append(anchor)","host.prepend(anchor)")
  }
  if(file==='src/admin2a/editor.css')s=change(s,'#chia-order{position:fixed;bottom:1.3rem;right:1.35rem;z-index:22;','#chia-order{position:static;display:inline-block;white-space:nowrap;margin-inline-end:.75rem;')
  if(file==='public/mix/catalog-data.js')s=change(s,/const hint = english \? .+/, "const hint = english ? 'Name, brand or code' : '品名、廠牌或品號'")
  if(file==='public/mix/scenery.js')return '// Synthetic scene.\n'
  if(file==='public/mix/footer.js')s=change(s,/const wordmark = [\s\S]*?let current/,"const wordmark = ''\n  let current")
  if(file==='src/site/Home.astro') {
    s=change(s,/const stats = \[[\s\S]+?\n\]/,"const stats = [['6A','Private test'],[catalog.items.length+'','Test items']]")
    s=change(s,/const breaks = \[[\s\S]*?const titles =/,'const serviceLines = (text: string) => [text]\nconst titles =')
    s=change(s,/home\.unchanged\.about_1[\s\S]*? : home\.about_1/,'home.about_1')
    s=change(s,/home\.unchanged\.about_2[\s\S]*? : home\.about_2/,'home.about_2')
    s=change(s,/<!-- Office locations[\s\S]+$/,'<template id="office-counties"><svg></svg></template>\n<template id="paper-map"><svg></svg></template>\n')
    s=change(s,/const drawings = \[[\s\S]*?const illustration =/,"const drawings = Array(4).fill('<path d=\"M38 62h76M76 24v76\"/>')\nconst illustration =")
    s=s.replace('Since <b>2002</b>','Trial <b>6A</b>').replace('為醫院、診所與藥局供應藥品。','以下均為合成資料。')
  }
  if(file==='src/site/catalogue.ts')s=change(s,/p\.title\.match\(\/\^\(\?:Chia Lin[^\n]*/,'p.title.match(/^Trial Sample /)')
  if(file==='src/site/Footer.astro')s=change(s,/\{en\?'Portfolio project.*?\}<\/small>/,"{en?'Private test with synthetic data.':'私有測試，內容與圖片皆為合成資料。'}</small>")
  if(file==='src/site/metadata.ts')s=change(s,/=> en\s*\? 'A specialist[\s\S]*?export function excerpt/,"=> en ? 'Private test catalogue' : '合成資料測試型錄'\nexport function excerpt")
  if(file==='src/site/Inquiry.astro')s=s.replace('to this computer','to the private test site').replace('交給本機處理','交給私有測試站處理')
  if(file==='public/mix/inquiry.js'){
    assert.equal(s.match(/credentials: 'omit'/g)?.length,2)
    s=s.replaceAll("credentials: 'omit'","credentials: 'same-origin'").replaceAll('本機','私有站').replaceAll('Local simulation','Private simulation')
  }
  if(file==='cloudflare.config.ts'){
    s=change(s,'const release = p.phase',[
      'if (!/^chia-lin-trial-p6a(?:dr)?$/.test(p.site) || p.ingress !== "none" ||',
      '    p.plan !== "free" || !["bootstrap","private"].includes(p.phase) ||',
      '    p.transport !== "off" || p.email !== "off" || indexing || delivery ||',
      '    !p.origin.startsWith("https://" + p.site + ".") || !/^https:\\/\\/[^.]+\\.[a-z0-9-]+\\.workers\\.dev$/.test(p.origin)) fail()',
      '  const release = p.phase'
    ].join('\n  '))
    s=change(s,'...(setup ? {CHIA_SETUP_SECRET',[
      '...(!setup ? {INQUIRY_MODE: bindings.text("mock"), INQUIRY_ORIGIN: bindings.text(p.origin),',
      '        INQUIRY_HASH_KEY: bindings.secret()} : {}),',
      '      ...(setup ? {CHIA_SETUP_SECRET'
    ].join('\n'))
  }
  if(file==='src/inquiry/preview.ts'){
    s=change(s,'read: ReadCatalogue) {','read: ReadCatalogue, mockOrigin?: string) {')
    s=change(s,"!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)","!mockOrigin || mockOrigin !== url.origin")
  }
  if(file==='src/pages/api/inquiry.ts'){
    s="import { env } from 'cloudflare:workers'\nimport { configuration } from '../../inquiry/notify'\n"+s
    s=change(s,'=> preview(request, (lang,codes)=>getCatalogue(lang,undefined,codes,false))',[
      '=> {',
      '  const config = configuration(new URL(request.url),import.meta.env.DEV,env)',
      "  return preview(request, (lang,codes)=>getCatalogue(lang,undefined,codes,false), config?.mode==='mock' ? config.origin : undefined)",
      '}'
    ].join('\n'))
  }
  if(file==='src/inquiry/notify.ts'){
    s=change(s,/  const local = [\s\S]*?\n\}\r?\n\r?\nexport const verifyURL=/,[
      "  const key=e.INQUIRY_HASH_KEY",
      "  if (dev || !key || key.length<32 || e.INQUIRY_MODE!=='mock' || url.protocol!=='https:' ||",
      "      url.origin!==e.INQUIRY_ORIGIN || !/^chia-lin-trial-p6a(?:dr)?\\.[a-z0-9-]+\\.workers\\.dev$/.test(url.host)) return null",
      "  return {mode:'mock',origin:url.origin,key,site:'',secret:'',",
      "    mail:{key:'',from:'sender@example.invalid',to:'inbox@example.invalid'},line:{token:'',to:'simulation'}}",
      "}", "","export const verifyURL="
    ].join('\n'))
    s=s.replace('https://api.brevo.com/v3/smtp/email','https://mail.example.invalid/').replace('https://api.line.me/v2/bot/message/push','https://line.example.invalid/')
  }
  if(file==='src/pages/api/inquiry-send.ts')s=change(s,"config?.mode==='live'?(url,init)=>fetch(url,init):simulate","simulate")
  if(file==='src/worker.ts'){
    // Even a previous secret retained by cf deploy cannot reopen setup on a private build.
    s=change(s,'const denied = authBoundary',[
      "if (!import.meta.env.CHIA_LOCK_SETUP && !['GET /_emdash/admin/setup','GET /_emdash/api/setup/status',",
      "        'POST /_emdash/api/setup','POST /_emdash/api/setup/admin','POST /_emdash/api/setup/admin/verify'].includes(request.method+' '+url.pathname))",
      "        return Response.json({success:false,error:{code:'RESTRICTED_CHANNEL'}},{status:403,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex'}})",
      "if (import.meta.env.CHIA_LOCK_SETUP && /^\\/+_emdash\\/(?:api|admin)\\/setup(?:\\/|$)/i.test(decodeURI(url.pathname)))",
      "        return Response.json({success:false,error:{code:'RESTRICTED_CHANNEL'}},{status:403,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex'}})",
      "      const denied = authBoundary"
    ].join('\n'))
  }
  if(file==='astro.config.mjs')s=change(s,"'import.meta.env.CHIA_PUBLIC':", "'import.meta.env.CHIA_LOCK_SETUP': JSON.stringify(JSON.parse(process.env.CHIA_CLOUD_PROFILE || '{}').phase !== 'bootstrap'),\n    'import.meta.env.CHIA_PUBLIC':")
  return s.replaceAll('嘉林藥品有限公司','合成型錄').replaceAll('嘉林藥品','合成型錄').replaceAll('嘉林','測試站')
    .replaceAll('Chia Lin Pharmaceuticals','Trial Catalogue').replaceAll('Chia Lin','Test Site').replaceAll('Chia-Lin','Test Site')
}

async function createSource() {
  const folder=mkdtempSync(join(local,'p6a-')), base=join(folder,basename(root))
  const snapshot={}, sanitized={}, pictures=[]
  for(const file of inputs.files){
    const orig=readInput(file)
    snapshot[file]=digest(orig)
    const data=image.test(file)?await fixture(file):file.endsWith('.woff2')?orig:Buffer.from(prepareText(file,orig.toString()))
    if(image.test(file)){pictures.push(file);assert.notEqual(digest(data),snapshot[file])}
    put(join(base,file),data)
    sanitized[file]=digest(data)
  }
  const expected=digest(JSON.stringify(snapshot))
  assert.equal(expected,'dd46f75df8bcbe137b7ae6c72c979fa2c96149ad5bed544737358a8843e390c9','Re-audit changed Phase 5 inputs')
  put(join(base,'ops/cloud-inputs.json'),json({...inputs,seedSHA256:sanitized['cms/seed.json']}))
  for(const f of ['ops/cloud-example.json','cms/start.sql','src/images/access.sql','src/inquiry/schema.sql','scripts/p5-init.mjs','scripts/p5-cloud-check.mjs','scripts/p5-cloud.mjs']){
    let content=readInput(f)
    if(f==='scripts/p5-cloud.mjs')content=change(content.toString(),"join(local,'cloud-cache')","join(root,'../../cloud-cache')")
    put(join(base,f),content)
  }
  return {folder,base,proof:{base:basename(folder),source:expected,staged:digest(JSON.stringify(sanitized)),replacedPictures:pictures.length,
    changed:Object.keys(snapshot).filter(k=>snapshot[k]!==sanitized[k]).length,files:inputs.files.length,allowlistSHA256:digest(readInput('ops/cloud-inputs.json')),builder:digest(read(import.meta.filename))}}
}

export function privacyCheck(base,id){
  const dir=join(base,'.local',id)
  const manifest=JSON.parse(read(join(dir,'manifest.json'))).manifest
  const oldImages=new Set(inputs.files.filter(f=>image.test(f)).map(f=>digest(readInput(f))))
  const old=JSON.parse(readInput('src/site/paths.json'))
  const aliases=old.products.flatMap(p=>[p.zh,p.en]).filter(p=>p&&p.length>15)
  const pack=join(dir,'prebuilt/.cloudflare/output/v1')
  let images=0
  for(const [file,hash] of Object.entries(manifest)){
    assert(!oldImages.has(hash),'Original image found')
    const b=read(join(pack,file))
    assert.equal(digest(b),hash)
    if(image.test(file))images++
    if(/\.(?:m?js|html|json|css|svg)$/.test(file)){
      const s=b.toString()
      assert(!/嘉林|Chia Lin|Chia-Lin Pharmaceuticals|新北三重|\\u5609\\u6797|20220926_Shuangxi|api\.brevo\.com|api\.resend\.com|api\.line\.me\/v2\/bot/i.test(s),'Trial source content in '+file)
      assert(!aliases.some(x=>s.includes(x)),'Legacy path in '+file)
    }
  }
  return {files:Object.keys(manifest).length,images,legacyPathsChecked:aliases.length,originalImagesMatched:0}
}

export async function prepare({site,subdomain,account,db,kv}){
  assert.match(site,/^chia-lin-trial-p6a(?:dr)?$/)
  assert.match(subdomain,/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/)
  const origin='https://'+site+'.'+subdomain+'.workers.dev'
  assert.equal(realpathSync.native(local),local)
  const {folder,base,proof}=await createSource()
  console.log(proof)
  const {build}=await import(pathToFileURL(join(base,'scripts/p5-cloud.mjs')))
  const {recheck}=await import(pathToFileURL(join(base,'scripts/p5-cloud-check.mjs')))
  const reports={}
  for(const phase of ['bootstrap','private']){
    const {id,report}=await build({site,origin,account,db,kv,phase,plan:'free',ingress:'none',transport:'off',email:'off'})
    assert.equal(recheck(base,id).outputSHA256,report.outputSHA256)
    assert.equal(report.sourceSHA256,proof.staged)
    reports[phase]={id,...report,privacy:privacyCheck(base,id)}
  }
  const data={...proof,offline:account===placeholder.account,site,origin,reports}
  put(join(folder,'trial.json'),json(data))
  if(data.offline)put(join(root,'evidence/6a','build-'+proof.base+'.json'),json(data))
  console.log('Rechecked',proof.base)
  return data
}
if(import.meta.main){
  assert.equal(process.argv.length,2)
  const test=spawnSync(process.execPath,['scripts/p5-cloud-test.mjs'],{cwd:root,encoding:'utf8',windowsHide:true})
  assert.equal(test.status,0,'Phase 5 preflight failed')
  console.log(test.stdout)
  await prepare({...placeholder,site:'chia-lin-trial-p6a',subdomain:'offline6a'})
}
