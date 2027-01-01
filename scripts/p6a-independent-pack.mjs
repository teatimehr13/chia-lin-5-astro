// All reads are restricted to this project's code, declared inputs and specific offline trial.
import assert from 'node:assert/strict'
import {join,resolve,relative} from 'node:path'
import {readFileSync as read,realpathSync,readdirSync,lstatSync,mkdirSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'

export const root=resolve(import.meta.dirname,'..')
const baseline='p6a-psc5wg'
export const dig=b=>createHash('sha256').update(b).digest('hex')
export const path=(...parts)=>{
  const p=join(root,...parts)
  assert(p.startsWith(root+'\\')&&realpathSync.native(p)===p)
  return p
}
export const bytes=(...parts)=>read(path(...parts))
export const json=(...parts)=>JSON.parse(bytes(...parts))
export const evidence=join('evidence','6a','independent')
export const save=(name,obj)=>{
  mkdirSync(join(root,evidence),{recursive:true})
  writeFileSync(join(path(evidence),name+'.json'),JSON.stringify(obj,null,2)+'\n',{flag:'wx'})
}
const img=/\.(?:svg|jpg|webp|png|ico)$/i
const knownOrigin='https://chia-lin-trial-p6a.offline6a.workers.dev'
const sourceHash='bdd526ebec231e209cd2e1d587ba5612cfd920ea6088af34f8cbd10933f75a34'
const list='ops/cloud-inputs.json'
const files=json(list).files
const fingerprint=(subdir='',names=files)=>Object.fromEntries(names.map(file=>[file,dig(bytes(subdir,file))]))
const imageHashes=new Set()
const textTerm=(s)=>s.toLowerCase().replace(/\\u([0-9a-f]{4})/g,(_,v)=>String.fromCharCode(parseInt(v,16)))
const terms=new Set()
for (const el of Object.values(json('src/site/paths.json')).flat()){
  for(const term of [el.zh,el.en]){
    if(!term)continue
    terms.add(textTerm(term))
    terms.add(textTerm(decodeURIComponent(term)))
  }
}
const pathTerms=terms.size
function addCopy(v){
  if(typeof v==='string'&&v.length>=16)terms.add(textTerm(v))
  if(v&&typeof v==='object')Object.values(v).forEach(addCopy)
}
addCopy(json('cms/site-copy.json'))
const trialPath=id=>join('.local',id,'chia-lin-5-astro')
export function verify(id) {
  assert(/^p6a-[A-Za-z0-9]{6}$/.test(id))
  const meta=json('evidence/6a','build-'+id+'.json')
  assert(meta.base===id&&meta.offline===true&&meta.origin===knownOrigin)
  assert.deepEqual(meta,json('.local',id,'trial.json'))
  assert.equal(meta.allowlistSHA256,dig(bytes(list)))
  const base=trialPath(id)
  const source=fingerprint(), stage=fingerprint(base)
  assert.equal(dig(JSON.stringify(source)),sourceHash)
  assert.equal(meta.source,sourceHash)
  assert.equal(dig(JSON.stringify(stage)),meta.staged)
  assert.equal(meta.files,files.length)
  const changed=files.filter(k=>source[k]!==stage[k])
  const replaced=changed.filter(k=>img.test(k))
  assert.equal(meta.changed,changed.length)
  assert.equal(meta.replacedPictures,replaced.length)
  assert.deepEqual(replaced,files.filter(k=>img.test(k)))
  replaced.forEach(k=>imageHashes.add(source[k]))
  assert.deepEqual(json(base,'src/site/paths.json'),{products:[],categories:[],stories:[]})
  // Verify the pinned baseline against its own staged manifest, before
  // comparing additions, removals and edits across different file lists.
  const previousList=bytes(trialPath(baseline),list)
  assert.equal(dig(previousList),'0de8a3539787bceffdd9f213fc73f0475f97c9e1720e40408ab323915a2d4483')
  const prev=fingerprint(trialPath(baseline),JSON.parse(previousList).files)
  assert.equal(dig(JSON.stringify(prev)),json('evidence/6a','build-'+baseline+'.json').staged)
  const delta=[...new Set([...files,...Object.keys(prev)])].filter(k=>prev[k]!==stage[k]).sort()
  const packs={}
  const result={
    checkedAt:new Date(),verifier:dig(read(import.meta.filename)),id,source:sourceHash,
    builder:meta.builder,builderMatchesWorkspace:meta.builder===dig(bytes('scripts/p6a-build.mjs')),
    staged:meta.staged,count:files.length,changed:changed.length,replaced:replaced.length,deltaFromFirst:delta,
    pictureSources:imageHashes.size,pathTerms,copyTerms:terms.size-pathTerms,profiles:{}
  }
  for(const phase of ['bootstrap','private']){
    const info=meta.reports[phase]
    assert(/^cloud-[A-Za-z0-9]{6}$/.test(info.id))
    const folder=join(base,'.local',info.id)
    const prebuilt=join(folder,'prebuilt')
    const destination=join(prebuilt,'.cloudflare/output/v1')
    assert.equal(info.deployAuthorized,false)
    assert(info.ingress==='none'&&info.transport==='off'&&info.plan==='free'&&info.email==='off')
    const manifest=json(folder,'manifest.json')
    assert.deepEqual(manifest.snapshot,stage)
    assert.deepEqual(manifest.original,stage)
    assert.equal(manifest.origin,knownOrigin)
    assert.equal(dig(bytes(folder,'after-setup.sql')),info.init.sha256)
    assert.deepEqual(json(destination,'config.json').settings,{accountId:'a'.repeat(32)})
    const cfg=json(destination,'workers/default/worker.config.json')
    assert.deepEqual(Object.keys(cfg).sort(),['name','compatibilityDate','compatibilityFlags','logpush','observability','workersDev','previewUrls','env','manifest'].sort())
    assert(cfg.workersDev===false&&cfg.previewUrls===false&&cfg.logpush===false&&cfg.name===meta.site)
    assert(cfg.observability.enabled===false&&cfg.observability.redactQueryString===true)
    assert(cfg.manifest.mainModule==='entry.mjs'&&cfg.compatibilityDate==='2026-12-22')
    assert.deepEqual(cfg.compatibilityFlags,['nodejs_compat'])
    assert.deepEqual(cfg.env,{
      DB:{type:'d1',name:meta.site+'-db',id:json('ops/cloud-example.json').db},
      MEDIA:{type:'r2',name:meta.site+'-media'},SESSION:{type:'kv',id:'c'.repeat(32)},
      IMAGES:{type:'images'},ASSETS:{type:'assets'},
      ...(phase==='private'?{
        INQUIRY_MODE:{type:'text',value:'mock'},INQUIRY_ORIGIN:{type:'text',value:knownOrigin},INQUIRY_HASH_KEY:{type:'secret'}
      }:{CHIA_SETUP_SECRET:{type:'secret'},CHIA_SETUP_UNTIL:{type:'secret'}})
    })
    const hashes={}, matches=new Set(),prefix='workers/default/bundle/',assetPrefix='workers/default/assets/'
    let assetCount=0,moduleCount=0,moduleBytes=0,assetBytes=0,images=0,maxAsset=0
    for(const name of readdirSync(path(prebuilt),{recursive:true})){
      const abs=path(prebuilt,name)
      if(lstatSync(abs).isDirectory())continue
      const key=relative(path(destination),abs).replaceAll('\\','/')
      assert(key==='config.json'||key==='workers/default/worker.config.json'||key.startsWith(prefix)||key.startsWith(assetPrefix))
      const data=read(abs),sum=dig(data)
      hashes[key]=sum
      assert.equal(sum,manifest.manifest[key])
      assert(!imageHashes.has(sum))
      assert(!/\.(?:sql|sqlite3?|db|map)(?:-wal|-shm)?$|\/(?:fixtures|evidence|\.local|backup|scripts)\/|\.env(?:\.|$)/i.test(key))
      if(key.startsWith(prefix)){moduleBytes+=data.length;moduleCount++}
      if(key.startsWith(assetPrefix)){assetBytes+=data.length;assetCount++;maxAsset=Math.max(maxAsset,data.length)}
      if(img.test(key)){
        images++
        assert.equal(sum,stage['public/'+key.slice(assetPrefix.length)])
      }
      if(!/\.(?:jpg|webp|png|ico|woff2)$/i.test(key)){
        const s=textTerm(data.toString())
        assert(!/嘉林|chia lin|chia-lin pharmaceuticals|api\.brevo\.com|api\.resend\.com|api\.line\.me\/v2\/bot|article-2729|x-lab-d1|x-local-summary|\.local[\\/]p6a-|sqlite format 3\x00/.test(s),'Trial material review needed: '+key)
        for(const term of terms)if(s.includes(term))matches.add(key)
      }
    }
    assert.deepEqual(hashes,manifest.manifest)
    const output=dig(JSON.stringify(Object.entries(hashes).sort()))
    assert.equal(output,info.outputSHA256)
    assert.equal(images,replaced.length)
    assert(moduleBytes<64*1024**2&&maxAsset<=25*1024**2&&assetCount<=20000)
    assert.match(bytes(destination,assetPrefix,'robots.txt').toString(),/^User-agent: \*\r?\nDisallow: \/\s*$/)
    assert.match(bytes(destination,assetPrefix,'_headers').toString(),/\/\*\r?\n +X-Robots-Tag: noindex/)
    assert.equal(matches.size,0,'Review possible legacy text in '+[...matches].join(','))
    packs[phase]={cfg,destination,prefix,files:Object.keys(hashes).filter(k=>k.startsWith(prefix)),output}
    result.profiles[phase]={output,files:Object.keys(hashes).length,moduleCount,moduleBytes,assetCount,assetBytes,maxAsset,images,legacyTextMatches:matches.size,originalImageMatches:0,ingress:info.ingress,workersDev:cfg.workersDev,previewUrls:cfg.previewUrls,secretNames:Object.keys(cfg.env).filter(k=>cfg.env[k].type==='secret')}
  }
  return {result,packs,origin:knownOrigin}
}
if(import.meta.main){
  const {result}=verify(process.argv[2])
  save('pack-'+result.id+'-'+Date.now(),result)
  console.log(result)
}
