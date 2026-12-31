import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {root, rules, sha} from './p5-cloud.mjs'
import {guard} from './p5-cloud-check.mjs'
import {cloudProfile} from '../cloudflare.config.ts'
import example from '../ops/cloud-example.json' with {type:'json'}
import inputs from '../ops/cloud-inputs.json' with {type:'json'}
import {checkInit} from './p5-init.mjs'

const origin='https://trial.example.org'
const profile=(change={},index,delivery)=>cloudProfile(JSON.stringify({...example,...change}),change.origin??example.origin,index,delivery)
const free=profile()
assert.equal(free.limits,undefined)
assert.deepEqual(Object.keys(free.resources),['DB','MEDIA','SESSION'])
assert.equal(profile({plan:'paid'}).limits.cpuMs,200)
const names=p=>Object.keys(p.resources).filter(key=>p.resources[key].type==='secret')
assert.deepEqual(names(profile({phase:'bootstrap'})),['CHIA_SETUP_SECRET','CHIA_SETUP_UNTIL'])
assert.deepEqual(names(profile({phase:'recovery'})),['CHIA_REENABLE_USER','CHIA_REENABLE_UNTIL'])
const routed={origin,ingress:'protected'}
const smtp=profile({...routed,phase:'recovery',email:'smtp'},null,origin)
assert.equal(names(smtp).filter(k=>k.startsWith('EMAIL_SMTP_')).length,6)
const email=profile({...routed,transport:'email'},null,origin)
assert.equal(names(email).length,6)
assert.equal(email.resources.INQUIRY_LINE.value,'off')
assert.deepEqual(email.triggers,[{type:'fetch',pattern:'trial.example.org/*'},{type:'scheduled',schedule:'17 * * * *'}])
const full=profile({...routed,transport:'email-line'},null,origin)
assert.equal(names(full).length,8)
assert.ok(!names(full).some(n=>n.startsWith('CHIA_')))
const production={origin,phase:'release',site:'chia-lin-prod-abc',ingress:'approved'}
const trial={origin:'https://chia-lin-trial-p6a.henry-web-studio.workers.dev',phase:'private',ingress:'none',site:'chia-lin-trial-p6a',transport:'email-line'}
const gated=profile(trial,undefined,trial.origin)
assert.equal(gated.resources.INQUIRY_MODE.value,'access')
assert.equal(gated.triggers,undefined)
assert.deepEqual(names(gated).sort(),['INQUIRY_DELIVERY','INQUIRY_HASH_KEY','TURNSTILE_SECRET','TURNSTILE_SITE_KEY'])
assert.throws(()=>profile(trial))
for(const change of [{plan:'paid'},{site:'chia-lin-trial-other'},{phase:'bootstrap'},{origin:'https://other.workers.dev'}]){
  assert.throws(()=>profile({...trial,...change},undefined,change.origin??trial.origin))
}
for(const invalid of [
  {foo:'x'},{plan:'premium'},{phase:'public'},{origin:'http://127.0.0.1'},{origin:origin+'/'},
  {account:''},{kv:example.account},{db:'old'},{site:'chia-lin-local-abc'},{transport:'mock'},
  {email:'smtp'},{phase:'bootstrap',transport:'email'},production,{...routed,transport:'email-line'},
  {...routed,email:'smtp',phase:'recovery'},{ingress:'approved'},{ingress:'protected'}
]) assert.throws(()=>profile(invalid))
assert.throws(()=>profile(production,'https://other.example.org'))
assert.throws(()=>profile(routed,origin))
assert.throws(()=>profile({...routed,phase:'recovery',transport:'email'},null,origin))
const read=f=>readFileSync(join(root,f),'utf8')
const r='public/robots.txt', h='public/_headers'
assert.match(rules(r,read(r),origin),/Disallow: \//)
assert.match(rules(h,read(h),origin),/noindex/)
assert.match(rules(r,read(r),origin,origin),/Sitemap: https:\/\/trial.example.org\/sitemap.xml/)
assert.doesNotMatch(rules(h,read(h),origin,origin),/X-Robots-Tag/)
assert.throws(()=>rules(r,read(r),origin,'https://other.example.org'))
const testfile='workers/default/bundle/entry.mjs'
for(const content of ['x-lab-probe','C:\\Users\\sample\\src','file:///home/operator/site','CHIA_TEST_SINK',
  '-----BEGIN PRIVATE KEY-----','RESEND_API_KEY=sample-private-marker','SQLite format 3\0','http://localhost:4799']){
  assert.throws(()=>guard(testfile,Buffer.from(content)))
}
for(const name of ['.env','backup.sql','db.sqlite','seed.json','assets.js.map','evidence/result.js','../escape.js'])
  assert.throws(()=>guard('workers/default/assets/mix/'+name,Buffer.from('')))
assert.equal(sha(read('cms/seed.json')),inputs.seedSHA256)
assert.ok(inputs.files.every(n=>!/\.sql$|fixtures|evidence|\.local|\.env$|\.test\.mjs/.test(n)))
console.log({profiles:'ok',guards:'ok',rules:'ok',inputs:inputs.files.length,init:checkInit()})
