// Node 24. Only validates prebuilt files. No credential, provisioning or upload mode.
// node scripts/p6a-cli.mjs <path-to-prebuilt> [<path-to-prebuilt> ...]
// node scripts/p6a-cli.mjs --self-test   (pinned Phase 5 examples only)
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {spawnSync} from 'node:child_process'
import {basename, dirname, join, relative, resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {isDeepStrictEqual} from 'node:util'
import {validateSeed} from 'emdash/seed'
import {recheck} from './p5-cloud-check.mjs'
import {checkInit, startupSQL} from './p5-init.mjs'

const root = resolve(import.meta.dirname,'..')
const read = file => fs.readFileSync(file,'utf8')
const json = file => JSON.parse(read(file))
const hash = value => createHash('sha256').update(value).digest('hex')
const version = json(join(root,'node_modules/cf/package.json')).version
assert.equal(version,'1.4.0')
const flags = ['deploy','--prebuilt','--dry-run','--no-provision']
const selfTest = process.argv.length===3 && process.argv[2]==='--self-test'
const samples = {
  'cloud-PJ0VjT':'9f34c4adb49ef30c331d6be840e5c8d40a3eb87b730ca5e9f3562fcfbf3c7ee9',
  'cloud-7uUG4c':'62e1c3771a7720a13b638fad4be0df9afb805859313ddef6600912110ff385cf'
}
const args = selfTest ? Object.keys(samples).map(id=>join(root,'.local',id,'prebuilt')) : process.argv.slice(2)
assert.ok(args.length,'Expected a prebuilt directory')
const init = checkInit()

// Only the columns used by the two product indexes. This is not a CMS installation.
function checkDDL() {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('CREATE TABLE ec_products(code TEXT, status TEXT, deleted_at TEXT, photo TEXT, locale TEXT, live_revision_id TEXT)')
    const schema = () => db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name GLOB 'chia_*' OR name GLOB 'cl_*' ORDER BY name").all()
    db.exec(startupSQL)
    const once = schema()
    assert.equal(once.filter(o=>o.type==='table').length,3)
    assert.equal(once.filter(o=>o.type==='index').length,4)
    db.exec(startupSQL)
    assert.deepEqual(schema(),once)
    return {...init,sqlitePasses:2,model:'in-memory application DDL with product column stub'}
  } finally { db.close() }
}

// Never pass inherited Cloudflare variables, a user profile, CLI logs or resource IDs to evidence.
const block = `
  import net from 'node:net'
  import tls from 'node:tls'
  import dns from 'node:dns'
  import dgram from 'node:dgram'
  import {syncBuiltinESMExports} from 'node:module'
  const stop=()=>process.exit(77)
  globalThis.fetch=net.connect=net.createConnection=net.Socket.prototype.connect=tls.connect=dgram.createSocket=stop
  for(const api of [dns,dns.promises]) for(const key of Object.keys(api)) if(/^(lookup|resolve|reverse)/.test(key)) api[key]=stop
  syncBuiltinESMExports()
`
function run(cwd) {
  const parent=join(root,'.local/p6a-a')
  fs.mkdirSync(parent,{recursive:true})
  assert.equal(fs.realpathSync.native(parent),parent)
  const home=fs.mkdtempSync(join(parent,'offline-'))
  const env={CI:'true',NO_COLOR:'1',NO_UPDATE_NOTIFIER:'1',CF_SEND_TELEMETRY:'false',
    CF_DELEGATION:'1',CF_TELEMETRY_DISABLED:'1',WRANGLER_SEND_METRICS:'false',
    HOME:home,USERPROFILE:home,LOCALAPPDATA:home,APPDATA:home,TEMP:home,TMP:home,TMPDIR:home,
    SystemRoot:process.env.SystemRoot,ComSpec:process.env.ComSpec}
  const permissions=[home,cwd,join(root,'node_modules'),join(root,'package.json')].map(path=>'--allow-fs-read='+path)
  const r=spawnSync(process.execPath,['--permission',...permissions,'--allow-fs-write='+home,
    '--import','data:text/javascript,'+encodeURIComponent(block),join(root,'node_modules/cf/bin/cf'),...flags],
    {env,cwd,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:90000})
  const text=r.stdout+'\n'+r.stderr
  assert.equal(r.status,0,'cf exit '+(r.error?.code??r.signal??r.status)+(r.status===77?' network attempt':'')+(text.includes('ERR_ACCESS_DENIED')?' permission denied':''))
  assert.ok(text.includes('--dry-run: exiting now.'),'No dry-run completion marker')
  const size=text.match(/Total Upload: ([\d.]+) KiB \/ gzip: ([\d.]+) KiB/)
  assert.ok(size,'Unexpected CLI output')
  for(const name of ['DB','SESSION','MEDIA','ASSETS','IMAGES'])assert.ok(text.includes('env.'+name),'CLI omitted '+name)
  return {exit:r.status,uploadKiB:Number(size[1]),gzipKiB:Number(size[2]),dryRunCompleted:true}
}

function inspect(path) {
  const cwd=resolve(path)
  const rel=relative(root,cwd).replaceAll('\\','/')
  assert.match(rel,/^\.local\/(?:p6a-[\w-]+\/chia-lin-5-astro\/\.local\/)?cloud-[a-zA-Z0-9]{6}\/prebuilt$/)
  assert.equal(fs.realpathSync.native(cwd),cwd)
  const base=dirname(cwd), id=basename(base), source=resolve(base,'../..')
  const output=join(cwd,'.cloudflare/output/v1')
  const worker=join(output,'workers/default')
  const hashes=recheck(source,id)
  const p=json(join(base,'preflight.json'))
  const {origin,manifest}=json(join(base,'manifest.json'))
  if(selfTest) {
    assert.equal(hashes.outputSHA256,samples[id])
    assert.equal(origin,'https://preview.example.invalid')
  } else {
    assert.ok(/^https:\/\/chia-lin-trial-p6a(?:dr)?\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/.test(origin),'Unexpected trial origin')
  }
  assert.ok(['private','bootstrap'].includes(p.phase) && p.plan==='free' && p.email==='off' &&
    p.transport==='off' && p.ingress==='none' && p.deployAuthorized===false,'Unexpected build profile')
  assert.deepEqual(p.init,init)
  const seed=read(join(source,'cms/seed.json'))
  const data=JSON.parse(seed)
  assert.ok(hash(seed)===p.seedSHA256 && validateSeed(data).valid,'Unexpected seed')
  assert.deepEqual(Object.keys(data).sort(),['collections','defaultLocale','meta','settings','version'])
  assert.equal(data.collections.length,7)
  assert.equal(data.collections.flatMap(c=>c.fields).length,82)
  assert.ok(data.collections.every(c=>!c.content && !c.entries && !c.items))
  const context=json(join(output,'config.json'))
  const {accountId}=context.settings
  assert.ok(/^[a-f0-9]{32}$/.test(accountId))
  assert.ok(isDeepStrictEqual(context,{producer:{name:'@cloudflare/vite-plugin',version:'2.2.3'},
    settings:{accountId},buildContext:{mode:'production',isPreview:false}}),'Unexpected build context')
  const config=json(join(worker,'worker.config.json'))
  const {name,env,observability}=config
  assert.equal(name,selfTest?'chia-lin-trial-dry':new URL(origin).hostname.split('.')[0])
  assert.ok(/^[a-f0-9]{32}$/.test(env.SESSION.id) && env.SESSION.id!==accountId)
  assert.ok(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(env.DB.id))
  const extra=p.phase==='bootstrap'?{CHIA_SETUP_SECRET:{type:'secret'},CHIA_SETUP_UNTIL:{type:'secret'}}:
    selfTest?{}:{INQUIRY_MODE:{type:'text',value:'mock'},INQUIRY_ORIGIN:{type:'text',value:origin},INQUIRY_HASH_KEY:{type:'secret'}}
  const expected={name,compatibilityDate:'2026-12-22',compatibilityFlags:['nodejs_compat'],logpush:false,
    observability:{enabled:false,redactQueryString:true},workersDev:false,previewUrls:false,
    env:{DB:{type:'d1',name:name+'-db',id:env.DB.id},MEDIA:{type:'r2',name:name+'-media'},
      SESSION:{type:'kv',id:env.SESSION.id},IMAGES:{type:'images'},ASSETS:{type:'assets'},...extra},
    manifest:{type:'partial',mainModule:'entry.mjs',modules:{}}}
  const checkOptions = actual => assert.ok(isDeepStrictEqual(actual,expected),'Wrong bindings, routing or Worker options')
  checkOptions(config)
  const negativeTests=[]
  for(const [key,change] of Object.entries({
    workersDev:{workersDev:true},previewUrls:{previewUrls:true},
    routes:{triggers:[{type:'fetch',pattern:'trial.example.invalid/*'}]},
    schedule:{triggers:[{type:'scheduled',schedule:'17 * * * *'}]},
    live:{env:{...env,INQUIRY_MODE:{type:'text',value:'live'}}},
    extraSecret:{env:{...env,RESEND_API_KEY:{type:'secret'}}}
  })){
    assert.throws(()=>checkOptions({...config,...change}),/Wrong bindings/)
    negativeTests.push(key)
  }
  const entry=read(join(worker,'bundle/entry.mjs'))
  assert.ok(entry.includes('expected = new URL("'+origin+'")') && entry.includes('authBoundary(request, "'+origin+'", false,'),'Compiled site origin or dev flag mismatch')
  assert.equal(read(join(worker,'assets/robots.txt')).replaceAll('\r','').trim(),'User-agent: *\nDisallow: /')
  assert.match(read(join(worker,'assets/_headers')).replaceAll('\r',''),/^\/\*\n  X-Robots-Tag: noindex, nofollow, noarchive$/m)
  function sizes(kind) {
    const files=Object.keys(manifest).filter(file=>file.startsWith('workers/default/'+kind+'/'))
    const lengths=files.map(file=>fs.statSync(join(output,file)).size)
    const result={files:files.length,bytes:lengths.reduce((sum,n)=>sum+n,0),maxBytes:Math.max(...lengths)}
    assert.deepEqual(result,p[kind])
    return result
  }
  const bundle=sizes('bundle'), assets=sizes('assets')
  assert.ok(bundle.bytes<=64*1024**2 && assets.files<=20000 && assets.maxBytes<=25*1024**2)
  const cli=run(cwd)
  assert.ok(Math.abs(cli.uploadKiB*1024-bundle.bytes)<6,'CLI and filesystem sizes differ')
  assert.deepEqual(recheck(source,id),hashes)
  return {id,phase:p.phase,...hashes,seedSHA256:p.seedSHA256,originSHA256:hash(origin),negativeTests,
    workersDev:false,previewUrls:false,triggers:[],logpush:false,observabilityEnabled:observability.enabled,
    bindingTypes:Object.fromEntries(Object.entries(env).map(([key,item])=>[key,item.type])),
    robotsDisallowAll:true,noindexStatic:true,bundle,assets,cli}
}

try {
  if(selfTest)await import('./p5-cloud-test.mjs')
  const report={startedUTC:new Date(),node:process.version,version,flags,selfTest,checkerSHA256:hash(read(import.meta.filename)),
    scope:'Offline prebuilt validation only. No remote account, Access, secret values, resource existence or startup verified.',
    init:checkDDL(),profiles:args.map(inspect),finishedUTC:new Date(),ok:true}
  const dir=join(root,'evidence/6a/a')
  fs.mkdirSync(dir,{recursive:true})
  assert.equal(fs.realpathSync.native(dir),dir)
  const file=join(dir,(selfTest?'self-test-':'cli-')+Date.now()+'.json')
  fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  console.log(relative(root,file),report.profiles.map(({id,phase,cli})=>({id,phase,...cli})))
} catch(error) {
  // Assertion diffs can include private hostnames and IDs. Do not persist them.
  const reason=error.generatedMessage?'check failed':String(error.message).split('\n')[0]
  console.error(error.code??error.name,reason.replace(/https?:\S+|[a-f0-9-]{30,}/ig,'[redacted]'),
    error.stack?.match(/p6a-cli\.mjs:\d+:\d+/)?.[0]??'')
  process.exitCode=1
}
