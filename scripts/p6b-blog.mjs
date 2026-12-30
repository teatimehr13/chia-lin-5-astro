// Build only. Fetches public, pinned template sources and Astro's public fonts.
// No account credentials, provisioning, activation or upload. Run in Node 24.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { join, dirname, resolve, relative } from 'node:path'
import fs from 'node:fs'
import { validateSeed } from 'emdash/seed'

const root=resolve(import.meta.dirname,'..')
const local=join(root,'.local/p6b-blog')
const commit='9787470108ded8a82d9a10b15e5953044ea48c46'
const template='templates/blog-cloudflare/'
const repo='emdash-cms/emdash'
const name='studio-blog-p6b'
const origin='https://'+name+'.henry-web-studio.workers.dev'
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const read=path=>fs.readFileSync(path,'utf8')
const json=path=>JSON.parse(read(path))
const save=(path,data)=>{
  fs.mkdirSync(dirname(path),{recursive:true})
  assert.equal(fs.realpathSync.native(dirname(path)),dirname(path))
  fs.writeFileSync(path,data,{flag:'wx'})
}
const stringify=data=>JSON.stringify(data,null,2)+'\n'
const dummy={account:'a'.repeat(32),db:'11111111-2222-4333-8444-555555555555',kv:'b'.repeat(32)}
const treeHash='da08941ba0df6d5a53bc30d2fbf3616ca7ab52f95c8ae654f382c5c0c1b94f53'
async function get(url){
  const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(20000)})
  if(!r.ok)throw Error('Official template unavailable: '+r.status)
  return Buffer.from(await r.arrayBuffer())
}
async function sources(){
  const cache=join(local,'source',commit)
  const list=join(cache,'tree.json')
  if(!fs.existsSync(list)){
    const {tree}=JSON.parse(await get('https://api.github.com/repos/'+repo+'/git/trees/'+commit+'?recursive=1'))
    const files=tree.filter(x=>x.path.startsWith(template) && x.type==='blob' &&
      /^(astro\.config|cloudflare\.config|src\/|seed\/|tsconfig|emdash-env|package\.json)/.test(x.path.slice(template.length)))
      .map(x=>[x.path.slice(template.length),x.sha])
    assert.equal(sha(JSON.stringify(files)),treeHash)
    save(list,stringify(files))
  }
  const tree=json(list)
  assert.equal(sha(JSON.stringify(tree)),treeHash)
  const data={}
  for(let i=0;i<tree.length;i+=6)await Promise.all(tree.slice(i,i+6).map(async ([file,id])=>{
    const path=join(cache,file)
    const cached=fs.existsSync(path)
    if(cached)assert.equal(fs.realpathSync.native(path),path)
    const buf=cached?fs.readFileSync(path):await get('https://raw.githubusercontent.com/'+repo+'/'+commit+'/'+template+file)
    assert.equal(createHash('sha1').update('blob '+buf.length+'\0').update(buf).digest('hex'),id,file)
    if(!cached)save(path,buf)
    data[file]=buf.toString('utf8')
  }))
  return data
}

function stage(files,cwd,profile){
  const {account,db,kv}=profile
  assert.match(account,/^[a-f0-9]{32}$/)
  assert.match(db,/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
  assert.match(kv,/^[a-f0-9]{32}$/)
  assert.notEqual(account,kv)
  const pkg=JSON.parse(files['package.json'])
  const lock=json(join(root,'package-lock.json')).packages
  for(const deps of [pkg.dependencies,pkg.devDependencies])for(const dep of Object.keys(deps)){
    const version=lock['node_modules/'+dep].version
    assert.equal(version,json(join(root,'node_modules',dep,'package.json')).version,dep)
    deps[dep]=version
  }
  assert.equal(pkg.dependencies.astro,'7.5.5')
  assert.equal(pkg.dependencies.emdash,'1.8.0')
  assert.equal(pkg.dependencies['@emdash-cms/cloudflare'],'1.8.0')
  assert.equal(pkg.devDependencies.cf,'1.4.0')
  delete pkg.scripts.deploy
  files['package.json']=stringify(pkg)
  const seed=JSON.parse(files['seed/seed.json'])
  delete seed.content
  assert.deepEqual(seed.collections.map(c=>c.slug),['posts','pages'])
  assert.ok(validateSeed(seed).valid)
  files['seed/seed.json']=stringify(seed)
  assert.ok(!files['seed/seed.json'].includes('$media'))
  files['astro.config.mjs']=files['astro.config.mjs']
    .replace('adapter: cloudflare(),','site: "'+origin+'",\n\tadapter: cloudflare({ remoteBindings: false, inspectorPort: false, imageService: "cloudflare-binding" }),')
    .replace('emdash({','emdash({\n\t\t\tsiteUrl: "'+origin+'",')
  // Single-editor profile. The native worker remains unchanged. No DO binding,
  // Cron Trigger, plugin loader, paid CPU override or public routing.
  files['cloudflare.config.ts']=[
    'import { bindings, defineConfig } from "cf/config"',
    'export default defineConfig({',
    '  accountId: "'+account+'",',
    '  worker: { name: "'+name+'", workersDev: false, previewUrls: false,',
    '    compatibilityDate: "2026-12-22", compatibilityFlags: ["nodejs_compat"],',
    '    entrypoint: "./src/worker.ts",',
    '    observability: { enabled: false, redactQueryString: true }, logpush: false,',
    '    env: {',
    '      DB: bindings.d1({ id: "'+db+'", name: "'+name+'-db" }),',
    '      MEDIA: bindings.r2({ name: "'+name+'-media" }),',
    '      SESSION: bindings.kv({ id: "'+kv+'" })',
    '    }',
    '  }',
    '})',''].join('\n')
  const snapshot={}
  for(const key of Object.keys(files).sort()){
    save(join(cwd,key),files[key])
    snapshot[key]=sha(files[key])
  }
  return {snapshot,dependencies:{...pkg.dependencies,...pkg.devDependencies}}
}
export function environment(base){
  const home=join(base,'home')
  fs.mkdirSync(home,{recursive:true})
  return {PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,ComSpec:process.env.ComSpec,
    HOME:home,USERPROFILE:home,TEMP:home,TMP:home,TMPDIR:home,APPDATA:home,LOCALAPPDATA:home,
    CI:'1',ASTRO_TELEMETRY_DISABLED:'1',WRANGLER_SEND_METRICS:'false',CF_SEND_TELEMETRY:'false',
    CF_TELEMETRY_DISABLED:'1',NO_UPDATE_NOTIFIER:'1',npm_config_userconfig:join(home,'empty.npmrc')}
}
export async function prepare(profile=dummy){
  fs.mkdirSync(local,{recursive:true})
  assert.equal(fs.realpathSync.native(local),local)
  const base=fs.mkdtempSync(join(local,'build-'))
  const cwd=join(base,'app')
  console.log('Isolated build',relative(root,base))
  const files=await sources()
  const {snapshot,dependencies}=stage(files,cwd,profile)
  save(join(base,'source.json'),stringify({commit,template,treeHash,dependencies,snapshot,lock:sha(read(join(root,'package-lock.json')))}))
  const env=environment(base)
  const result=spawnSync(process.execPath,[join(root,'scripts/p6b-blog-build.mjs'),'build'],{
    cwd,env,timeout:180000,windowsHide:true,stdio:'inherit'})
  if(result.error)throw result.error
  assert.equal(result.status,0)
  return base
}
if(import.meta.main)await prepare()
