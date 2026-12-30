import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {schema} from './p5-inquiry-install.mjs'
import {configuration,simulate} from '../src/inquiry/notify.ts'
import {submit,expireReceipts} from '../src/inquiry/submit.ts'
import {mkdirSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'

const origin='http://localhost:4751'
const config=configuration(new URL(origin),true,{INQUIRY_MODE:'mock'})
const results={at:new Date().toISOString(),scope:'local Miniflare D1, inquiry tables only, excludes CMS and catalogue'}
const mf=new Miniflare(convertV4MiniflareOptions({
  host:'127.0.0.1',port:4751,cf:false,telemetry:{enabled:false},modules:true,d1Databases:{DB:'lab'},
  resourcePersistencePath:resolve(import.meta.dirname,'../.local/inquiry-'+randomUUID()),
  script:'export default {fetch(){return new Response(null,{status:403})}}'
}))
try {
  const raw=await mf.getD1Database('DB')
  await raw.batch(schema.split(';').filter(s=>s.trim()).map(s=>raw.prepare(s.trim())))
  let stats
  const count=({meta})=>{stats.statements++;stats.read+=meta.rows_read;stats.written+=meta.rows_written}
  // first() omits metadata. Execute the same single-row SQL with all() to meter it.
  const db={
    prepare(sql){return {bind(...args){
      const statement=raw.prepare(sql).bind(...args)
      return {statement,async first(){
        const result=await statement.all()
        count(result)
        return result.results[0]??null
      }}
    }}},
    async batch(q){const r=await raw.batch(q.map(p=>p.statement));r.forEach(count);return r}
  }
  const contact={company:'',name:'Test',email:'qa@example.invalid',phone:'00000000',message:'local simulation'}
  const input={kind:'contact',contact,lang:'zh',items:[],website:'',consent:true,token:'local-test'}
  const sample=async(key,data={},now=1000)=>{
    stats={statements:0,read:0,written:0}
    const req=new Request(origin+'/api/inquiry-send/',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({...input,...data})})
    const response=await submit(req,config,db,async()=>{throw Error('unexpected lookup')},simulate,now)
    results[key]={...stats,status:response.status}
    return response.status
  }
  assert.equal(await sample('first'),200)
  assert.equal(await sample('replay'),200)
  assert.equal(await sample('badToken',{token:'x'}),403)
  assert.equal(await sample('noConsent',{consent:false}),403)
  stats={statements:0,read:0,written:0}
  const entries=async()=>await raw.prepare('SELECT COUNT(*) n FROM chia_inquiry').first('n')
  for(const [cron,mode] of [['17 * * * *','mock'],['0 * * * *','live']]){
    await expireReceipts(cron,{DB:db,INQUIRY_MODE:mode})
    assert.equal(await entries(),1)
    assert.equal(stats.statements,0)
  }
  await expireReceipts('17 * * * *',{DB:db,INQUIRY_MODE:'live'})
  assert.equal(await entries(),0)
  assert.equal(await raw.prepare('SELECT COUNT(*) n FROM chia_inquiry_limit').first('n'),0)
  await assert.rejects(expireReceipts('17 * * * *',{DB:{...db,batch:async()=>[{success:true},{success:false}]},INQUIRY_MODE:'live'}),/RECEIPT_EXPIRY_FAILED/)
  results.cron={mockSkipped:true,otherCronSkipped:true,liveClearedBoth:true,brokenBatchReported:true}
  results.purgeAfterExpiry=stats
  mkdirSync(new URL('../evidence/5/',import.meta.url),{recursive:true})
  writeFileSync(new URL('../evidence/5/inquiry-cost.json',import.meta.url),JSON.stringify(results,null,2)+'\n')
  console.log(results)
} finally {await mf.dispose()}
