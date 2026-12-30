// Compatibility harness for the three-product 2A pages. This fixture has its own
// seed, isolated storage and routes. It is not a substitute for 4D public tests.
import {lab,astro} from './runtime.mjs'
import {session} from './local.mjs'
import {provision} from './provision.mjs'
import {copyFileSync,readFileSync,writeFileSync,readdirSync,realpathSync,statSync} from 'node:fs'
import {resolve} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
const p=lab('regress'),port=4622,origin='http://localhost:'+port
// 2A uses the pre-conversion seed, never the full 4D store.
for(const name of ['reference.mjs','guard.mjs'])
 copyFileSync(resolve('../chia-lin-4d1-astro/src/approval',name),resolve(p.dir,'src/approval',name))
const cfg=resolve(p.dir,'astro.config.mjs')
writeFileSync(cfg,readFileSync(cfg,'utf8').replaceAll('4799','4622'))
let server=await astro(p,'dev',port)
try{
 let api=await session({origin,setup:true})
 await api('/auth/logout','POST',{})
 await server.close()
 await delay(2300)
 const dir=resolve(p.dir,'.local/db',p.id,'v3/d1/miniflare-D1DatabaseObject')
 assert.equal(realpathSync.native(dir),dir)
 const files=readdirSync(dir).filter(f=>/^[a-f0-9]{64}\.sqlite$/.test(f))
 assert.equal(files.length,1)
 const file=resolve(dir,files[0])
 assert.equal(statSync(file).nlink,1)
 const db=new DatabaseSync(file)
 try{
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ec_products").get().n,0)
  db.exec('CREATE TABLE chia_reference_write (id INTEGER PRIMARY KEY CHECK(id=1), token TEXT NOT NULL, acquired_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)')
  db.exec("CREATE UNIQUE INDEX cl_d1_product_code ON ec_products(lower(trim(code))) WHERE status='published' AND deleted_at IS NULL")
 }finally{db.close()}
 server=await astro(p,'dev',port)
 api=await session({origin})
 await provision(api)
 await api('/auth/logout','POST',{})
 const runner=spawn(process.execPath,['--test','--test-isolation=none','scripts/front.test.mjs'],{stdio:['ignore','pipe','pipe'],windowsHide:true})
 let text=''
 for(const stream of [runner.stdout,runner.stderr])stream.on('data',chunk=>{text+=chunk})
 const [exitCode]=await once(runner,'exit')
 writeFileSync('evidence/4d/legacy-front.txt',p.id+'\n'+text)
 console.log(p.id,exitCode,text.slice(-460))
 assert.equal(exitCode,0)
}finally{await server.close()}
