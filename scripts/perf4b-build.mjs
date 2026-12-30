// Only disposable local roots. No provision, migration or API call in the source sites.
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { astro, digest, root } from './runtime.mjs'
import { startFour, copyFour } from './four-lab.mjs'
import { seedMenus } from './nav4b-seed.mjs'

export const out = resolve(root, 'evidence/4b/perf')
mkdirSync(out, { recursive: true })
export const save = (file, obj) => writeFileSync(resolve(out, file+'.json'), JSON.stringify(obj,null,2)+'\n')
export const read = file => JSON.parse(readFileSync(resolve(out, file+'.json')))
export const order = ['before','after']
const ports = {before:4637,after:4636}
const files = ['src','public','cms','package.json','tsconfig.json','astro.config.mjs','cloudflare.config.ts','fixtures/paths.json']
function sources(dir) {
  const hash = createHash('sha256')
  for (const name of files) {
    const entries = ['src','public','cms'].includes(name)
      ? readdirSync(resolve(dir,name), {recursive:true,withFileTypes:true}).filter(i=>i.isFile())
        .map(i=>resolve(i.parentPath,i.name)).sort() : [resolve(dir,name)]
    for (const file of entries) hash.update(file.slice(dir.length)).update(readFileSync(file))
  }
  return hash.digest('hex')
}

function previous() {
  const id = 'full-'+randomUUID().slice(0,12)
  const dir = resolve(root,'.local',id)
  assert.ok(!existsSync(dir))
  mkdirSync(dir)
  for (const name of files) cpSync(resolve(root,'../chia-lin-astro-site',name),resolve(dir,name),{recursive:true})
  const config = resolve(dir,'astro.config.mjs')
  writeFileSync(config,readFileSync(config,'utf8').replaceAll('4501',String(ports.before)))
  const project = { id, dir, kind:'full' }
  copyFour(project,'phase34')
  return project
}
export async function prepare(version,offlineSetup) {
  const start = new Date()
  const origin = 'http://localhost:'+ports[version]
  const source = sources(version==='before'?resolve(root,'../chia-lin-astro-site'):root)
  let project, menus
  if (version==='before') project = previous()
  else {
    assert.ok(existsSync(resolve(root,'.local/prepared/v3')))
    const lab = await startFour('perf',4635)
    project = lab.project
    try {
      menus = await seedMenus(lab.api)
      await lab.api('/auth/logout','POST',{})
    } finally { await lab.server.close() }
    const config = resolve(project.dir,'astro.config.mjs')
    writeFileSync(config,readFileSync(config,'utf8').replaceAll('localhost:4635','localhost:'+ports.after))
  }
  // On Windows, the workerd child may still be releasing the WAL after Astro exits.
  if(offlineSetup) {
    await delay(2000)
    await offlineSetup(project)
  }
  console.log(version, project.id, 'building', new Date())
  const app = sources(project.dir)
  const build = await astro(project,'build')
  const server = await astro(project,'preview',ports[version])
  try {
    const r = await fetch(origin+'/',{headers:{'x-lab-probe':'local'},redirect:'manual'})
    await r.arrayBuffer()
    const d1 = JSON.parse(r.headers.get('x-lab-d1'))
    console.log(version,r.status,d1)
    assert.equal(r.status,200)
    assert.ok(d1?.queries>0 && d1.read>0 && d1.missing===0)
    assert.equal(digest(project.dir),build)
    return {version,origin,id:project.id,start,finish:new Date(),source,app,build,menus,pilot:d1}
  } finally { await server.close() }
}
export async function serve(version,data=read('builds')[version]) {
  assert.match(data.id,/^full-[a-f0-9]{8}-[a-f0-9]{3}$/)
  const project = { id:data.id,dir:resolve(root,'.local',data.id),kind:'full' }
  assert.equal(digest(project.dir),data.build)
  const server = await astro(project,'preview',ports[version])
  return { ...server, origin:'http://localhost:'+ports[version], verify:()=>assert.equal(digest(project.dir),data.build) }
}
if (import.meta.main) {
  const selection = process.argv.slice(2)
  const result = selection.length ? read('builds') : { node:process.version }
  for (const version of selection.length?selection:order) {
    assert.ok(order.includes(version))
    result[version] = await prepare(version)
    save('builds',result)
  }
}
