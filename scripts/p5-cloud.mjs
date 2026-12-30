// Offline build. Only the separate cache command can fetch locked npm packages.
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve, basename } from 'node:path'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { cloudProfile } from '../cloudflare.config.ts'
import { checkInit, startupSQL } from './p5-init.mjs'
import inputs from '../ops/cloud-inputs.json' with {type:'json'}
import example from '../ops/cloud-example.json' with {type:'json'}

export const root = resolve(import.meta.dirname,'..')
const local = join(root,'.local')
const win = process.platform === 'win32'
const read = file => fs.readFileSync(file,'utf8')
export const sha = value => createHash('sha256').update(value).digest('hex')
const put = (file,data) => fs.writeFileSync(file,data,{flag:'wx'})
function safeFile(base,path) {
  assert.ok(!path.split('/').includes('..') && !/[:\\]/.test(path) && !path.startsWith('/'))
  const file = resolve(base,path)
  assert.ok(fs.lstatSync(file).isFile() && fs.realpathSync.native(file) === file,'Unsafe input path')
  return fs.readFileSync(file)
}

export function stage(dir, profile, indexOrigin, delivery) {
  const target = cloudProfile(JSON.stringify(profile),profile.origin,indexOrigin,delivery)
  const init = checkInit()
  const snapshot = {}
  const original = {}
  fs.mkdirSync(dir)
  for (const name of inputs.files) {
    let data = safeFile(root,name)
    original[name]=sha(data)
    if (name === 'cms/seed.json') assert.ok(sha(data) === inputs.seedSHA256,'Review schema changes before building')
    if (name === 'public/_headers' || name === 'public/robots.txt') {
      data = rules(name,data.toString(),profile.origin,indexOrigin)
    }
    const file = join(dir,name)
    fs.mkdirSync(dirname(file),{recursive:true})
    put(file,data)
    snapshot[name]=sha(data)
  }
  const lock = JSON.parse(read(join(dir,'package-lock.json')))
  assert.equal(lock.lockfileVersion,3)
  for (const [name,p] of Object.entries(lock.packages)) {
    if (name) assert.ok(/^https:\/\/registry\.npmjs\.org\//.test(p.resolved) && /^sha512-[\w+/]{86}==$/.test(p.integrity),'Unpinned dependency')
  }
  put(join(dirname(dir),'after-setup.sql'),startupSQL)
  return {target,init,snapshot,original}
}

export function rules(name,data,origin,indexOrigin) {
  if (indexOrigin && indexOrigin !== origin) throw Error('Origin mismatch')
  if (name === 'public/robots.txt') {
    assert.equal(data.replaceAll('\r','').trim(),'User-agent: *\nDisallow: /')
    return indexOrigin ? 'User-agent: *\nDisallow: /_emdash/\nDisallow: /api/\nDisallow: /catalog-order/\nSitemap: '+origin+'/sitemap.xml\n' : data
  }
  assert.ok(data.includes('X-Robots-Tag: noindex, nofollow, noarchive'))
  return indexOrigin ? data.replace(/^\s*X-Robots-Tag: noindex, nofollow, noarchive\r?\n/m,'') : data
}

function run(args,cwd,env) {
  const r=spawnSync(process.execPath,args,{cwd,env,timeout:240000,windowsHide:true,encoding:'utf8',maxBuffer:4000000})
  if (r.error) throw r.error
  if (r.status !== 0) {
    console.error((r.stderr+'\n'+r.stdout).split(/\r?\n/).filter(s=>!/secret|password|token|cookie|https?:/i.test(s)).slice(-20).map(s=>s.slice(0,200)).join('\n'))
    throw Error('Offline step failed: '+basename(args[0]))
  }
}
function offlineEnv(base) {
  const home=join(base,'home')
  fs.mkdirSync(home)
  const env={PATH:process.env.PATH,HOME:home,USERPROFILE:home,TEMP:home,TMP:home,TMPDIR:home,
    APPDATA:home,LOCALAPPDATA:home,CI:'1',ASTRO_TELEMETRY_DISABLED:'1',WRANGLER_SEND_METRICS:'false',
    CF_TELEMETRY_DISABLED:'1',NO_UPDATE_NOTIFIER:'1',npm_config_userconfig:join(home,'empty.npmrc')}
  if(win) Object.assign(env,{SystemRoot:process.env.SystemRoot,ComSpec:process.env.ComSpec})
  return env
}
export async function build(profile,{indexOrigin,delivery,cache=false}={}) {
  assert.ok(win ? basename(root)==='chia-lin-5-astro' : root==='/app')
  assert.ok(!Object.keys(process.env).some(k=>/^(CHIA_|INQUIRY_|TURNSTILE_|EMAIL_SMTP_|LINE_|BREVO_|RESEND_|CF_API|CLOUDFLARE_|LAB_)/i.test(k)),'Use a clean environment')
  fs.mkdirSync(local,{recursive:true})
  assert.equal(fs.realpathSync.native(local),local)
  const startUTC = new Date()
  const base=fs.mkdtempSync(join(local,'cloud-'))
  console.log('Isolated workspace',basename(base))
  const cwd=join(base,'app')
  const input=stage(cwd,profile,indexOrigin,delivery)
  const env=offlineEnv(base)
  const npm=win ? join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js') : fs.realpathSync.native(join(dirname(process.execPath),'npm'))
  run([npm,'ci',cache?'--prefer-offline':'--offline','--registry=https://registry.npmjs.org/',
    '--no-audit','--no-fund','--ignore-scripts','--cache',join(local,'cloud-cache')],cwd,env)
  if(cache)return console.log('npm cache ready')
  run(['scripts/d4-perf-css.mjs','--check'],cwd,env)
  Object.assign(env,{CHIA_CLOUD_PROFILE:JSON.stringify(profile),CHIA_SITE_URL:profile.origin})
  if(indexOrigin)env.CHIA_PUBLIC_ORIGIN=indexOrigin
  if(delivery)env.CHIA_DELIVERY_ORIGIN=delivery
  run(['scripts/p5-cloud-astro.mjs','build'],cwd,env)
  const {inspect} = await import('./p5-cloud-check.mjs')
  const report=await inspect({input,profile,base,cwd,env,startUTC,root})
  put(join(base,'preflight.json'),JSON.stringify(report,null,2)+'\n')
  console.log(report)
  assert.equal(report.staleInputs.length,0,'Source changed during build. Blocked. Rebuild.')
  return {id:basename(base),report}
}
if (import.meta.main) {
  const [mode='free',delivery,...extra]=process.argv.slice(2)
  assert.ok(!extra.length && /^(free|cache|bootstrap|paid|profile)$/.test(mode))
  const profile=mode==='profile' ? JSON.parse(safeFile(local,'cloud-profile.json')) :
    {...example,...(mode==='bootstrap'?{phase:'bootstrap'}:mode==='paid'?{plan:'paid'}:{})}
  assert.notEqual(profile.phase,'release','Public build requires separate approval')
  await build(profile,{cache:mode==='cache',delivery})
}
