// Run on stopped disposable p5-init-check catalogues only. Copy only the
// populated D1 to an empty current-code lab. No secrets or old KV/R2 copied.
import {DatabaseSync,backup as sqliteBackup} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import fs from 'node:fs'
import {resolve,dirname,basename} from 'node:path'
import assert from 'node:assert/strict'
import {emptyFour} from './four-lab.mjs'
import {databaseFile} from './d1-install.mjs'
import {root} from './runtime.mjs'
import {backup,restore,release,transfer,openBundle} from './p5-backup.mjs'
import {dump,replay} from './p5-backup-data.mjs'

const [confirmation,...ids]=process.argv.slice(2)
assert(confirmation==='--stopped'&&ids.length>0)
const results={started:new Date(),localOnly:true,release:release(),tests:[],complete:false}
for(const k of Object.keys(process.env))if(/^(P5_|CHIA_|LAB_|CLOUDFLARE_|CF_API|INQUIRY_|TURNSTILE_|EMAIL_|LINE_|BREVO_|RESEND_)/.test(k))delete process.env[k]
process.env.ASTRO_TELEMETRY_DISABLED='1'
process.env.WRANGLER_SEND_METRICS='false'
process.env.P5_BACKUP_KEY=randomBytes(32).toString('hex')
process.env.P5_TRANSFER_KEY=randomBytes(32).toString('hex')
for(const id of ids){
  assert.match(id,/^full-[0-9a-f]{8}-[0-9a-f]{3}$/)
  const evidence=JSON.parse(fs.readFileSync(resolve(root,'evidence/5/init-'+id+'.json')))
  assert(evidence.complete&&evidence.project===id)
  const original=databaseFile({id,dir:resolve(root,'.local',id)})
  const p=emptyFour(4742)
  const state=resolve(p.dir,'.local/db',p.id,'v3')
  const dest=resolve(state,'d1/miniflare-D1DatabaseObject',basename(original))
  fs.mkdirSync(dirname(dest),{recursive:true})
  fs.mkdirSync(resolve(state,'r2/miniflare-R2BucketObject'),{recursive:true})
  const db=new DatabaseSync(original,{readOnly:true})
  let data
  try{
    data=dump(db)
    assert(data.media.length===0&&data.summary.pending===0&&data.summary.passkeys===1)
    await sqliteBackup(db,dest)
  }finally{db.close()}
  assert.throws(()=>replay(data.statements,db=>{
    db.exec('CREATE INDEX bad_extra ON ec_products (created_at)')
    dump(db)
  }),/Schema drift/)
  const image=backup(p.id)
  assert.equal(image.summary.sqlSHA256,data.summary.sqlSHA256)
  const moved=transfer(image.name)
  assert.equal(openBundle(moved.name).summary.accounts,0)
  const copy=await restore(image.name)
  assert.deepEqual(copy.summary,image.summary)
  assert.equal(copy.summary.objects,0)
  const test={id,source:p.id,isolated:copy.target.id,steps:copy.batches,summary:copy.summary,
    sessionCopied:copy.sessionCopied,transferPublicCredentials:moved.summary.passkeys,unexpectedIndexRefused:true}
  for(const dir of ['public','src']){
    const file=resolve(copy.target.dir,dir,'backup-drift-check.txt')
    fs.writeFileSync(file,'drift',{flag:'wx'})
    assert.throws(()=>release(copy.target.id),/Code changed/)
    fs.unlinkSync(file)
    assert.equal(release(copy.target.id),results.release)
    test[dir+'DriftRefused']=true
  }
  results.tests.push(test)
  console.log(id,copy.target.id,'done')
}
results.complete=true
results.ended=new Date()
fs.writeFileSync(resolve(root,'evidence/5/backup-native-'+results.tests[0].source+'.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'})
