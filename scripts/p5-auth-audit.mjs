// From the project root use npm.cmd audit --json --ignore-scripts |
// node scripts/p5-auth-audit.mjs. Only public package metadata is queried.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
const lock=readFileSync('package-lock.json')
const packages=JSON.parse(lock).packages
const pkg=JSON.parse(readFileSync('package.json','utf8'))
assert.deepEqual(packages[''].dependencies,pkg.dependencies)
let raw=''
for await (const chunk of process.stdin)raw+=chunk
const {auditReportVersion,metadata,vulnerabilities}=JSON.parse(raw.replace(/^\uFEFF/,''))
assert.equal(auditReportVersion,2)
assert.equal(typeof metadata?.vulnerabilities?.total,'number')
const registry='https://registry.npmjs.org'
const lines=Object.entries(packages).filter(([name])=>name)
assert.ok(lines.every(([,item])=>new URL(item.resolved).origin===registry))
const deprecated=lines.filter(([,item])=>item.deprecated)
  .map(([path,item])=>({path,version:item.version,reason:item.deprecated}))
const lookups=['emdash','@emdash-cms/auth','@emdash-cms/cloudflare','astro','@astrojs/cloudflare','@oslojs/crypto','@oslojs/webauthn']
const versions=[]
for (const name of lookups) {
  const installed=packages['node_modules/'+name].version
  const url=registry+'/'+name.replace('/','%2f')+'/latest'
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(20000)})
  assert.equal(response.status,200)
  const result=await response.json()
  assert.equal(result.name,name)
  versions.push({name,installed,latest:result.version,latestDeprecated:result.deprecated})
}
const report={at:new Date(),node:process.version,registry,
  lockSha256:createHash('sha256').update(lock).digest('hex'),
  auditReportVersion,metadata,reported:Object.keys(vulnerabilities),
  versions,deprecated,authDeps:packages['node_modules/@emdash-cms/auth'].dependencies,overrides:pkg.overrides}
mkdirSync('evidence/5',{recursive:true})
const file='evidence/5/auth-deps-'+Date.now()+'.json'
writeFileSync(file,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log(file,metadata,versions,deprecated.length)
if(metadata.vulnerabilities.total>0)process.exitCode=1
