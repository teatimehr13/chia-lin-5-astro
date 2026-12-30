// Ensure a development command alone does not opt a server into lab auth.
// Use a fresh full-* root and change only the lab opt-in in its own config.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { makeFour } from './four-lab.mjs'
import { astro } from './runtime.mjs'
import { versionGuard } from '../src/approval/version.mjs'
import { workflowGuard } from '../src/approval/workflow.mjs'

const port = 4669
const origin = 'http://localhost:' + port
const project = makeFour('gate',port)
const report = { start:new Date(), copy:project.id, port, complete:false, disabled:[], checks:[] }
const config = resolve(project.dir,'astro.config.mjs')
const original = readFileSync(config,'utf8')
const modified = original.replace(/'import\.meta\.env\.CHIA_DEV_LAB': JSON\.stringify\([^\n]*?\.test\(state\)\)/,
  "'import.meta.env.CHIA_DEV_LAB': 'false'")
assert.notEqual(modified, original)
writeFileSync(config,modified)
const server = await astro(project,'dev',port)
try {
  for (const path of ['/auth/dev-bypass','/setup/dev-bypass']) {
    for (const method of ['GET','POST']) {
      const response = await fetch(origin+'/_emdash/api'+path,{
        method, redirect:'error', headers:{ origin, 'X-EmDash-Request':'1' }
      })
      const json = await response.json()
      report.disabled.push({path,method,status:response.status,code:json.error?.code})
      assert.equal(response.status,403)
      assert.equal(json.error?.code,'UNREVIEWED_CHANNEL')
      assert.equal(response.headers.has('Set-Cookie'),false)
    }
  }
  const mode = await fetch(origin+'/_emdash/api/auth/mode', {redirect:'error'})
  assert.equal((await mode.json()).data.authMode,'passkey')
  // The following checks use the same middleware directly, no login needed.
  const context = (path,method,headers = {}) => {
    const url = new URL('/_emdash/api'+path, origin)
    const body = ['GET','DELETE'].includes(method) ? undefined : JSON.stringify({_rev:'reviewed'})
    return {url, request:new Request(url,{method,headers,body})}
  }
  const reserved = {user:{id:'local',email:'dev@emdash.local',role:50}}
  assert.equal((await workflowGuard({...context('/auth/me','GET'),locals:reserved})).status,403)
  assert.equal(await workflowGuard({...context('/auth/logout','POST'),locals:reserved}),undefined)
  report.checks.push('reserved lab account refused outside lab, logout allowed')
  for (const path of ['/visual-editing','/import','/relations','/snapshot','/schema','/mcp','/content/news/one/room',
    '/content/news/one/translations','/content/products/one/references','/content/news/one/terms']) {
    const result = await workflowGuard(context(path,'POST'))
    assert.equal(result.status,403)
    report.checks.push(path)
  }
  for (const referrer of [undefined, origin+'/', origin+'/_emdash/admin/content/news/one']) {
    const headers = {'Sec-Fetch-Site':'same-origin', ...(referrer && {referer:referrer})}
    const denied = await versionGuard(context('/content/news/one','PUT',headers))
    assert.equal(denied.status,428)
    assert.equal((await denied.json()).error.code,'EDITOR_UNAVAILABLE')
    assert.equal(await versionGuard(context('/content/news/one','PUT',{
      ...headers,'X-ChiaLin-Editor':'reviewed'
    })), undefined)
    report.checks.push('form guard ' + (referrer || 'no referrer'))
  }
  report.complete = true
} finally {
  await server.close()
  report.flags = server.flags()
  report.end = new Date()
  const file='evidence/4d/security-gate-'+project.id+'.json'
  writeFileSync(file,JSON.stringify(report,null,2)+'\n')
  console.log(file)
}
