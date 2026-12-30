// Accept only the numeric report shape reviewed in the isolated local run.
import {readFileSync,realpathSync,writeFileSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
const root=resolve(import.meta.dirname,'..')
const index=process.argv[2]||'0'
assert(['0','1','2'].includes(index))
const file=join(process.env.USERPROFILE,'Downloads','P6A-operator-check-9a74'+(index==='0'?'':' ('+index+')')+'.json')
const local=join(root,'evidence/6a')
const known=JSON.parse(readFileSync(join(local,'local-browser-qa-1798600540130.json')))
try{
  if(!existsSync(file)){console.log('Not yet downloaded');process.exit(2)}
  assert(realpathSync.native(file)===file)
  const bytes=readFileSync(file)
  assert(bytes.length<22000)
  const data=JSON.parse(bytes)
  const number=n=>Number.isSafeInteger(n)&&n>=0
  const values=x=>Object.values(x).every(v=>number(v)||typeof v==='boolean')
  const labels=new Set(known.rows.map(r=>r.label))
  assert(data.rows.length<=43&&Array.isArray(data.checks)&&data.checks.length<=6)
  assert(number(data.start)&&data.start>=Date.parse('2026-12-30T03:15:30Z')&&data.end<=Date.now()+60000&&number(data.end))
  const proof={start:data.start,end:data.end,complete:data.complete===true,logout:data.logout===true,rows:[],checks:[]}
  for(const r of data.rows){
    const {label,...counts}=r
    assert(labels.has(label)&&values(counts)&&Object.keys(counts).every(k=>['seq','at','status','ms','bytes','noindex','noStore','exceeded'].includes(k)))
    proof.rows.push({label,...counts})
  }
  for(const step of data.checks){
    const schema=known.checks.find(r=>r.label===step.label)
    assert(schema&&values(step.values)&&Object.keys(step.values).every(k=>Object.hasOwn(schema.values,k)))
    proof.checks.push({label:step.label,values:step.values})
  }
  const name='manual-qa-'+data.start+'.json'
  writeFileSync(join(local,'cloud',name),JSON.stringify(proof,null,2)+'\n',{flag:'wx'})
  console.log(name,proof.complete,proof.logout,proof.rows.length,proof.checks,proof.rows.slice(-4))
}catch(e){console.log('Not accepted',e.stack?.match(/p6a-result\.mjs:\d+/)?.[0]);process.exitCode=1}
