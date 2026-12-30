// Copy only the prebuilt Worker and assets. No Cloudflare account operations.
import fs from 'node:fs'
import {join,resolve,relative,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {environment} from './p6b-blog.mjs'
const root=resolve(import.meta.dirname,'..')
const local=join(root,'.local/p6b-blog')
const sha=b=>createHash('sha256').update(b).digest('hex')
const read=p=>fs.readFileSync(p,'utf8')
const json=p=>JSON.parse(read(p))
const stringify=v=>JSON.stringify(v,null,2)+'\n'
const worker='workers/default/worker.config.json'
const output='.cloudflare/output/v1'
const name='studio-blog-p6b'
const dummy={account:'a'.repeat(32),db:'11111111-2222-4333-8444-555555555555',kv:'b'.repeat(32)}
function scan(dir,copy,profile,building=false) {
  const manifest={}
  let modules=0,assets=0
  for(const entry of fs.readdirSync(dir,{recursive:true,withFileTypes:true})){
    if(entry.isDirectory())continue
    const p=join(entry.parentPath,entry.name)
    assert(entry.isFile() && fs.realpathSync.native(p)===p)
    const file=relative(dir,p).replaceAll('\\','/')
    if(file.startsWith('workers/prerender/')&&building)continue
    assert.match(file,/^(config\.json|workers\/default\/(worker\.config\.json|bundle\/(chunks\/)?[\w.-]+\.mjs|assets\/(_headers|_astro\/(fonts\/)?[\w.-]+\.(js|css|woff2))))$/)
    let bytes=fs.readFileSync(p)
    if(file.includes('/bundle/'))modules++
    if(file.includes('/assets/'))assets++
    if(!file.endsWith('.woff2')){
      const text=bytes.toString()
      assert(!/chia-lin|CHIA_|ec_products|嘉林|unsplash\.com|[a-z]:[\\/]+users[\\/]|p6b-blog[\\/]|-----BEGIN [^-\n]*PRIVATE KEY-----/i.test(text),file)
    }
    if(copy && profile && [worker,'config.json'].includes(file)){
      const cfg=JSON.parse(bytes)
      if(file===worker){
        cfg.env.DB.id=profile.db
        cfg.env.SESSION.id=profile.kv
      }else cfg.settings.accountId=profile.account
      bytes=Buffer.from(JSON.stringify(cfg))
    }
    if(copy){
      const to=join(copy,file)
      fs.mkdirSync(dirname(to),{recursive:true})
      fs.writeFileSync(to,bytes,{flag:'wx'})
    }
    manifest[file]=sha(bytes)
  }
  assert(modules && assets && assets<=20000 && manifest['workers/default/bundle/entry.mjs'])
  return {modules,assets,manifest,outputSHA256:sha(JSON.stringify(Object.entries(manifest).sort()))}
}
export function dryRun(cwd){
  const env={...environment(dirname(cwd)),NO_COLOR:'1',CF_DELEGATION:'1'}
  const block="import net from 'node:net';import tls from 'node:tls';import dns from 'node:dns';import dgram from 'node:dgram';import {syncBuiltinESMExports} from 'node:module';const stop=()=>process.exit(77);globalThis.fetch=net.connect=net.createConnection=net.Socket.prototype.connect=tls.connect=dgram.createSocket=stop;for(const api of [dns,dns.promises])for(const key of Object.keys(api))if(/^(lookup|resolve|reverse)/.test(key))api[key]=stop;syncBuiltinESMExports()"
  const permissions=[env.HOME,cwd,join(root,'node_modules'),join(root,'package.json')].map(path=>'--allow-fs-read='+path)
  const r=spawnSync(process.execPath,['--permission',...permissions,'--allow-fs-write='+env.HOME,
    '--import','data:text/javascript,'+encodeURIComponent(block),join(root,'node_modules/cf/bin/cf'),
    'deploy','--prebuilt','--dry-run','--no-provision'],{env,cwd,windowsHide:true,encoding:'utf8',timeout:90000})
  const out=r.stdout+'\n'+r.stderr
  assert.equal(r.status,0,'cf offline dry run failed: '+(r.error?.code??r.signal??r.status))
  assert(out.includes('--dry-run: exiting now.'))
  for(const binding of ['DB','SESSION','MEDIA','ASSETS','IMAGES'])assert(out.includes('env.'+binding))
  const size=out.match(/Total Upload: ([\d.]+) KiB \/ gzip: ([\d.]+) KiB/)
  assert(size && +size[2]<3072)
  return {exit:r.status,uploadKiB:+size[1],gzipKiB:+size[2]}
}
export function pack(build,profile=dummy){
  assert.match(build,/^build-[a-zA-Z0-9]{6}$/)
  const base=join(local,build)
  assert.equal(fs.realpathSync.native(base),base)
  for(const key of ['account','kv'])assert.match(profile[key],/^[a-f0-9]{32}$/)
  assert.match(profile.db,/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
  assert.notEqual(profile.account,profile.kv)
  if(profile!==dummy)for(const key in dummy)assert.notEqual(profile[key],dummy[key])
  const input=join(base,'app',output)
  const src=json(join(base,'source.json'))
  const prebuilt=profile===dummy?join(base,'prebuilt'):join(fs.mkdtempSync(join(base,'bound-')),'prebuilt')
  const dir=join(prebuilt,output)
  const copied=scan(input,fs.existsSync(prebuilt)?null:dir,profile===dummy?null:profile,true)
  assert.deepEqual(scan(dir),copied)
  const {account,kv,db}=profile
  assert.deepEqual(json(join(dir,'config.json')).settings,{accountId:account})
  assert.deepEqual(json(join(dir,'config.json')).buildContext,{mode:'production',isPreview:false})
  assert.deepEqual(json(join(dir,worker)),{name,compatibilityDate:'2026-12-22',compatibilityFlags:['nodejs_compat'],
    logpush:false,observability:{enabled:false,redactQueryString:true},workersDev:false,previewUrls:false,
    env:{DB:{type:'d1',name:name+'-db',id:db},MEDIA:{type:'r2',name:name+'-media'},SESSION:{type:'kv',id:kv},
      IMAGES:{type:'images'},ASSETS:{type:'assets'}},manifest:{type:'partial',mainModule:'entry.mjs',modules:{}}})
  const dry=dryRun(prebuilt)
  assert.deepEqual(scan(dir),copied)
  const {manifest,...summary}=copied
  const report={...summary,dry,build,placeholder:profile===dummy,commit:src.commit,dependencies:src.dependencies}
  fs.writeFileSync(join(dirname(prebuilt),'manifest.json'),stringify({manifest,...report}),{flag:'wx'})
  console.log({prebuilt:relative(root,prebuilt),...report})
  return {prebuilt,...report}
}
if(import.meta.main)pack(process.argv[2])
