// Validate local files ONLY. This command has no alternate upload mode.
// https://developers.cloudflare.com/cf/ci/#check-pull-requests-with-a-dry-run
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {recheck} from './p5-cloud-check.mjs'

const root=resolve(import.meta.dirname,'..')
const json=file=>JSON.parse(fs.readFileSync(file))
const version=json(join(root,'node_modules/cf/package.json')).version
assert.equal(version,'1.4.0')
assert.equal(process.argv.length,2)
const report={time:new Date(),version,profiles:[],mode:'prebuilt dry run only, no provisioning or credentials',ok:false}
// Block Node HTTP, fetch and sockets. A network attempt is a failed test.
const block="import net from 'node:net'; import {syncBuiltinESMExports} from 'node:module';"+
  "const stop=()=>{console.error('Offline check failed');process.exit(77)};"+
  "globalThis.fetch=net.connect=net.createConnection=net.Socket.prototype.connect=stop;syncBuiltinESMExports()"
for(const label of ['free','bootstrap','paid','recovery','index']){
  const {id,sourceSHA256,outputSHA256,deployAuthorized}=json(join(root,'evidence/5/cloud-'+label+'.json'))
  assert.equal(deployAuthorized,false)
  const hashes=recheck(root,id)
  assert.equal(hashes.sourceSHA256,sourceSHA256)
  assert.equal(hashes.outputSHA256,outputSHA256)
  const base=join(root,'.local',id)
  const saved=json(join(base,'manifest.json'))
  assert.equal(saved.origin,label==='recovery'||label==='index'?'https://chia-lin-test.example.org':'https://preview.example.invalid')
  const home=fs.mkdtempSync(join(base,'offline-'))
  const env={CI:'true',NO_COLOR:'1',NO_UPDATE_NOTIFIER:'1',CF_SEND_TELEMETRY:'false',WRANGLER_SEND_METRICS:'false',
    HOME:home,USERPROFILE:home,LOCALAPPDATA:home,APPDATA:home,TEMP:home,TMP:home,TMPDIR:home,
    SystemRoot:process.env.SystemRoot,ComSpec:process.env.ComSpec}
  const args=['--permission','--allow-fs-read='+root,'--allow-fs-write='+home,
    '--import','data:text/javascript,'+encodeURIComponent(block),join(root,'node_modules/cf/bin/cf'),
    'deploy','--prebuilt','--dry-run','--no-provision']
  const r=spawnSync(process.execPath,args,{env,cwd:join(base,'prebuilt'),windowsHide:true,encoding:'utf8',timeout:90000})
  const note=(r.stdout+'\n'+r.stderr).trim().replaceAll(root,'[project]').replaceAll(root.replaceAll('\\','/'),'[project]')
  console.log(label,r.status,note.slice(-460))
  assert.equal(r.status,0)
  assert.deepEqual(recheck(root,id),hashes)
  report.profiles.push({label,id,outputSHA256,exit:r.status,note:note.slice(-700)})
}
report.ok=true
fs.writeFileSync(join(root,'evidence/5/cli-dry.json'),JSON.stringify(report,null,2)+'\n')

