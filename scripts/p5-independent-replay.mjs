// Execute the existing authentication suite on isolated ports and under our
// own evidence namespace. The lock restorer uses the same hook for its fixed
// simulator ports. No file or application is rewritten by these substitutions.
import {registerHooks} from 'node:module'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {dirname,basename} from 'node:path'

export function ownPorts(mode){
  for(const [name,value] of Object.entries({ASTRO_TELEMETRY_DISABLED:'1',WRANGLER_SEND_METRICS:'false',CF_TELEMETRY_DISABLED:'1'}))process.env[name]=value
  assert(['auth','lock'].includes(mode))
  const names=mode==='auth'?['p5-auth.mjs','p5-auth-lab.mjs','p5-auth-recovery.mjs']:['p5-lock.mjs']
  return registerHooks({load(url,context,next){
    const loaded=next(url,context)
    if(!url.startsWith('file:'))return loaded
    const file=fileURLToPath(url)
    if(dirname(file)!==import.meta.dirname||!names.includes(basename(file)))return loaded
    const original=Buffer.from(loaded.source).toString()
    const source=mode==='auth'?original.replaceAll('4760','4784').replaceAll('4764','4785').replaceAll('evidence/5/auth-','evidence/5/independent-auth-')
      :original.replaceAll('4758','4782').replaceAll('4759','4783')
    assert(source!==original)
    return {...loaded,source}
  }})
}
if(import.meta.main){
  assert.equal(process.argv.length,2)
  const hooks=ownPorts('auth')
  try{await import('./p5-auth.mjs')}finally{hooks.deregister()}
}
