// Closed-host transition for the single, confirmed database. No general SQL input.
import {createHash} from 'node:crypto'
import {checkInit,startupSQL} from './p5-init.mjs'
import {preflightSql,seedPlan,expectedTotals,verifySql} from './p6a-data.mjs'

const digest=plan=>createHash('sha256').update(JSON.stringify(plan)).digest('hex')
export async function trialData({db,call,expect,record,phase}){
  expect(['init','check','seed','verify'].includes(phase)&&db.name==='chia-lin-trial-p6a-db'&&
    /^[a-f0-9-]{36}$/.test(db.id),'dedicated trial model only')
  const route='/d1/database/'+db.id+'/query'
  const execute=async(label,statements,writing=false)=>{
    const body=statements.length===1?{sql:statements[0]}:{batch:statements.map(sql=>({sql}))}
    const list=await call(label,route,'POST',body)
    expect(list.length===statements.length&&list.every(r=>r.success&&Number.isInteger(r.meta?.rows_read)&&Number.isInteger(r.meta.rows_written)&&
      (writing||r.meta.rows_written===0)),'acknowledged '+label)
    record(label+' counters',{statements:list.length,rowsRead:list.reduce((n,r)=>n+r.meta.rows_read,0),rowsWritten:list.reduce((n,r)=>n+r.meta.rows_written,0)})
    return list[0].results?.[0]
  }
  const account=await execute('registered trial',["SELECT (SELECT count(*) FROM users) AS users,(SELECT count(*) FROM users WHERE role=50 AND disabled=0 AND email='operator-6a@example.invalid') AS admin,(SELECT count(*) FROM credentials) AS registered,(SELECT count(*) FROM options WHERE name IN ('emdash:setup_complete','emdash:seed_complete') AND value='true') AS ready,(SELECT count(*) FROM sqlite_schema WHERE type='table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*') AS tables"])
  record('synthetic admin counts',account)
  expect(account.users===1&&account.admin===1&&account.registered===1&&account.ready===2&&account.tables===(phase==='init'?82:85),'single synthetic owner with one credential')
  if(phase==='init'){
    const checked=checkInit()
    expect(checked.sha256==='99592d244c96e98a0a4fa0585a406d79a75427fda820790cad9544336c3540a3','same seven setup statements')
    const ddl=startupSQL.replace(/^--.*$/gm,'').split(';').map(q=>q.trim()).filter(Boolean)
    await execute('site DDL',ddl,true)
  }
  if(phase!=='verify'){
    const row=await execute('initial model preflight',[preflightSql()])
    expect(row.ready===1,'fresh catalogue ready')
    if(phase!=='seed')return
    const plan=seedPlan()
    expect(plan.length===18&&digest(plan)==='08930a53a8f5a503abaa70eaeaf18ccd93c6dd2118371ce7e847f137e6e21875','reviewed synthetic batch only')
    await execute('synthetic content',plan,true)
  }
  const totals=await execute('catalogue counts',[verifySql])
  const expected=expectedTotals()
  record('catalogue',Object.fromEntries(Object.keys(expected).map(k=>[k,Number.isInteger(totals[k])?totals[k]:null])))
  expect(Object.entries(expected).every(([key,value])=>totals[key]===value),'matching synthetic population')
  const relations=await execute('foreign keys',['SELECT count(*) AS violations FROM pragma_foreign_key_check'])
  expect(relations.violations===0,'foreign keys intact')
  record('foreign key violations',relations.violations)
}
