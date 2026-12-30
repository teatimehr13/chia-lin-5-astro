// Offline-only acceptance profiles. Reserved hosts and fake resource IDs
// are fixed in code. This runner cannot deploy or select a real target.
import {build,root} from './p5-cloud.mjs'
import {recheck} from './p5-cloud-check.mjs'
import sample from '../ops/cloud-example.json' with {type:'json'}
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const name=process.argv[2]
assert.equal(process.argv.length,3)
assert.ok(['free','paid','bootstrap','index','recovery'].includes(name))
const origin='https://chia-lin-test.example.org'
const profile={...sample,...({
  free:{},paid:{plan:'paid'},bootstrap:{phase:'bootstrap'},
  recovery:{phase:'recovery',email:'smtp',origin,ingress:'protected'},
  index:{phase:'release',origin,site:'chia-lin-prod-dry',ingress:'approved',transport:'email-line'}
})[name]}
const {id,report}=await build(profile,name==='index'?{delivery:origin,indexOrigin:origin}:name==='recovery'?{delivery:origin}:{})
const checked=recheck(root,id)
assert.equal(report.outputSHA256,checked.outputSHA256)
assert.equal(report.deployAuthorized,false)
const result=JSON.stringify({id,...report},null,2)+'\n'
writeFileSync(join(root,'evidence/5/cloud-'+name+'-'+id.slice(6)+'.json'),result,{flag:'wx'})
writeFileSync(join(root,'evidence/5/cloud-'+name+'.json'),result)
console.log('Verified',name,id)

