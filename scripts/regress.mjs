// Never mutate the user's catalogue. Run the 1B checks on a fresh three-product lab.
import {lab,startDev,root} from './runtime.mjs'
import {readFileSync,writeFileSync,existsSync,copyFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
const p=lab('regress')
const cfg=resolve(p.dir,'astro.config.mjs')
writeFileSync(cfg,readFileSync(cfg,'utf8').replaceAll('4601','4622'))
const report={state:p.id,start:new Date(),complete:false}
async function run(args,name) {
  const cli=spawn(process.execPath,args,{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']})
  let out=''
  for(const stream of [cli.stdout,cli.stderr])stream.on('data',d=>{out+=d})
  const [code]=await once(cli,'exit')
  console.log(name,code,out.slice(-400))
  if(code!==0){
    console.error(server.catalogError(),out.split('\n').filter(l=>l.includes('✖')).slice(0,8))
    throw Error('Check failed: '+name)
  }
  writeFileSync('evidence/'+name+'.txt',out)
}
const {server,api}=await startDev(p,4622)
try{
  await api('/auth/logout','POST',{})
  console.log('regression initialized',p.id)
  await run(['--test','--test-isolation=none','fixtures/products.test.mjs','cms/seed.test.mjs','src/approval/plugin.test.mjs','scripts/front.test.mjs'],'tests')
  if(!process.argv.includes('--quick')){
    if(existsSync('evidence/lifecycle.json'))copyFileSync('evidence/lifecycle.json','evidence/lifecycle-'+p.id+'.json')
    await run(['scripts/lifecycle.mjs'],'stages')
    const r=JSON.parse(readFileSync('evidence/lifecycle.json'))
    report.verified=Object.keys(r.checks).length
    report.issues=r.findings
    assert.equal(r.complete,true)
    assert.deepEqual(r.findings,[])
    assert.equal(r.observations.englishPromotedWithChinese.simultaneous,true)
    assert.equal(r.observations.categoryDelete.status,409)
  }
  report.complete=true
}finally{
  report.flags=server.flags()
  await server.close()
  report.end=new Date()
  writeFileSync('evidence/regression.json',JSON.stringify(report,null,2))
}
