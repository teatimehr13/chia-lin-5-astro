// Offline selection of the compatibility tests that create their own disposable copies.
// No deployment, login to an external service, or caller-supplied command or origin.
import {root} from './runtime.mjs'
import {fingerprint} from './d1-independent.mjs'
import {resolve,basename} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
assert.equal(basename(root),'chia-lin-5-astro')
const unit=['cms/seed.test.mjs','src/approval/plugin.test.mjs',...fs.readdirSync(resolve(root,'scripts'))
  .filter(f=>f.endsWith('.test.mjs')&&f!=='front.test.mjs').map(f=>'scripts/'+f)]
const jobs={
  unit:['unit','d4-perf-css --check','d4-deps'],
  content:['d1-codes','d4-paths','d4-news-race','d4-fault parallel','d4-fault post','d4-independent-tree'],
  security:['d1-rights','d1-rights-topics','d1-version-http','d1-version-forms','d1-version-browser'],
  editor:['d4-ui','d4-ui-large','d4-sort','language4b','topics4b','nav4b-check'],
  browser:['independent4b','independent4b-boundary','four-integration','four-suite','d4-private','d1-inquiry'],
  media:['image4b-upload']
}
const keys=process.argv.slice(2)
const tests=(keys.length?keys:Object.keys(jobs)).flatMap(k=>Object.hasOwn(jobs,k)?jobs[k]:Object.values(jobs).flat().filter(t=>t.split(' ')[0]===k))
assert.ok(tests.length && tests.every(Boolean))
for(const key of keys)assert.ok(Object.hasOwn(jobs,key)||tests.some(t=>t.split(' ')[0]===key))
for(const d of ['4b','4d','4d1','5'])fs.mkdirSync(resolve(root,'evidence',d),{recursive:true})
const folder=resolve(root,'evidence/5/run-'+Date.now())
fs.mkdirSync(folder)
const results={started:new Date(),node:process.version,tests:[],complete:false}
const save=()=>fs.writeFileSync(resolve(folder,'results.json'),JSON.stringify(results,null,2))
const hash=file=>createHash('sha256').update(fs.readFileSync(resolve(root,file))).digest('hex')
const version=()=>({...fingerprint(root),config:hash('astro.config.mjs'),cloud:hash('cloudflare.config.ts'),lock:hash('package-lock.json')})
const env={...process.env,ASTRO_TELEMETRY_DISABLED:'1',WRANGLER_SEND_METRICS:'false',npm_config_offline:'true'}
for(const k of Object.keys(env))if(/^(CHIA_|LAB_|CLOUDFLARE_|CF_API|INQUIRY_|TURNSTILE_|LINE_|BREVO_|RESEND_)/.test(k))delete env[k]
console.log(folder)
for(const test of tests) {
  const [name,...args]=test.split(' ')
  const cmd=name==='unit'?['--test',...unit]:['scripts/'+name+'.mjs',...args]
  const row={test,start:new Date(),before:version()}
  results.tests.push(row)
  save()
  const child=spawn(process.execPath,cmd,{cwd:root,env,stdio:['ignore','pipe','pipe'],windowsHide:true})
  let text=''
  for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{text+=chunk})
  const [exit,signal]=await once(child,'close')
  const log=text.replace(/[^\r\n]*(?:[?&]token=|password=|authorization:|cookie:|key=sk-|X-Chia-Setup:)[^\r\n]*/gi,'[private]')
    .replaceAll(root,'[project]').replaceAll(root.replaceAll('\\','/'),'[project]')
  fs.writeFileSync(resolve(folder,test.replaceAll(' ','-')+'.txt'),log)
  const ok=exit===0&&!signal
  Object.assign(row,{end:new Date(),exit,signal,ok,stableInputs:JSON.stringify(row.before)===JSON.stringify(version())})
  console.log(test,ok?'passed':'failed',row.stableInputs?'':'(source changed)',ok?'':log.slice(-750))
  if(!ok)process.exitCode=1
  save()
}
results.complete=results.tests.every(x=>x.ok)
results.end=new Date()
save()
