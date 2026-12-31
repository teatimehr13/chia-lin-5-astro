import {installSettings} from './settings-install.mjs'
import {lab,astro,root} from './runtime.mjs'
import {session} from './local.mjs'
import fs from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {installD1} from './d1-install.mjs'
import {installD4} from './d4-model.mjs'
import {installUI} from './d4-ui-install.mjs'
import {installInquiry} from './p5-inquiry-install.mjs'
import {installMedicine} from './medicine-install.mjs'
export function copyFour(project, version='backup-4b/interactive'){
  assert.ok(['prepared','restored-4b/interactive','backup-4b/interactive'].includes(version))
  const dir=resolve(project.dir,'.local/db',project.id)
  assert.ok(dir.startsWith(root+'\\.local\\')&&!fs.existsSync(dir))
  const src=resolve(root,'.local',version)
  assert.ok(fs.existsSync(resolve(src,'v3')))
  fs.cpSync(src,dir,{recursive:true,errorOnExist:true,force:false})
}
export function makeFour(kind,port,opts={}){
  assert.ok(/^\w+$/.test(kind))
  const project=emptyFour(port)
  copyFour(project,opts.version)
  installD1(project)
  if(!opts.legacy) {
    project.conversion=installD4(project)
    installUI(project)
    if (kind==='ui'||kind==='studio'||opts.settings) installSettings(project)
    installInquiry(project)
    if (kind==='studio' || kind==='ui' || opts.medicine) installMedicine(project)
  }
  return project
}
// Recovery must start with a new private directory and no database or KV.
export function emptyFour(port){
  assert.ok(Number.isInteger(port)&&port>=4602&&port<=4799&&![4616,4699].includes(port))
  const project=lab('full')
  const config=resolve(project.dir,'astro.config.mjs')
  const allow=[project.dir,resolve(root,'node_modules','@emdash-cms','admin','dist','styles.css')]
  const source=fs.readFileSync(config,'utf8').replaceAll('4799',String(port)).replace('server: { watch:', 'server: { fs: { allow: '+JSON.stringify(allow)+' }, watch:')
  // The nested Vite lab uses /@fs/... for the parent package's admin CSS.
  // Cloudflare dev serves even the ?url JS import as text/css on that path.
  // Resolve just this URL import in the lab. The stylesheet link stays intact.
  const file='/@fs/'+allow[1].split(String.fromCharCode(92)).join('/')
  const shim=`{name:'lab-admin-css-url',configureServer(server){
    server.middlewares.use((req,res,next)=>{
      if(req.url?.split('?')[0]!==${JSON.stringify(file)}||!new URL(req.url,'http://localhost').searchParams.has('url'))return next()
      res.setHeader('Content-Type','text/javascript')
      res.end('export default '+JSON.stringify(req.url.split('?')[0]))
    })
  }}`
  fs.writeFileSync(config,source.replace('vite: { server:', 'vite: { plugins: ['+shim+'], server:'))
  return project
}
export async function startFour(kind,port,opts={}){
 const project=makeFour(kind,port,opts)
 if(kind==='visual')await (await import('./visual4b-install.mjs')).installVisual(project.dir)
 if(opts.before)await opts.before(project)
 const server=await astro(project,'dev',port)
 const origin='http://localhost:'+port
 try {
  const api=await session({origin})
  return {server,api,origin,project}
 }catch(e){await server.close();throw e}
}
if(import.meta.main){
 const [kind,num]=process.argv.slice(2)
 const {origin,api,server}=await startFour(kind,Number(num))
 if(kind==='visual')await (await import('./four-migrate.mjs')).migrateFour(api)
 if(kind==='visual'||kind==='ui')await (await import('./nav4b-seed.mjs')).seedMenus(api)
 if(kind==='ui')await api('/auth/me','POST',{action:'dismissWelcome'})
 console.log(origin,(await api('/content/products?limit=1')).items.length,'first record found',server.pid)
 await api('/auth/logout','POST',{})
}
