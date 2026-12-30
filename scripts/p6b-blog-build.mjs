// Isolated Astro build. Strip the absolute Windows paths in Vite and SSR metadata.
import { build } from 'astro'
import { realpathSync } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const path = realpathSync.native(process.cwd()).replaceAll('\\','/')
assert.match(path,/\/\.local\/p6b-blog\/build-[a-zA-Z0-9]{6}\/app$/)
const prefix = pathToFileURL(path).href
const project = realpathSync.native(join(import.meta.dirname,'..')).replaceAll('\\','/')
await build({ integrations:[{
  name:'private-build-paths',
  hooks:{'astro:build:done':async () => {
    const chunks=join(path,'.cloudflare/output/v1/workers/default/bundle/chunks')
    const original='"absoluteServerDir":"'+prefix+'/'
    let hits=0
    for(const file of await readdir(chunks)) {
      if(!file.endsWith('.mjs')) continue
      const p=join(chunks,file), code=await readFile(p,'utf8')
      if(code.includes(original)){
        hits++
        await writeFile(p,code.replace(original,'"absoluteServerDir":"file:///app/')
          .replaceAll(pathToFileURL(project).href+'/node_modules/', 'file:///app/node_modules/')
          .replaceAll(project+'/node_modules/', '/app/node_modules/'))
      }
    }
    assert.equal(hits,1,'Unexpected Astro manifest layout')
  }}
}], vite:{ build:{sourcemap:false},plugins:[{
  name:'private-build-paths', apply:'build',enforce:'post',
  renderChunk(code) {
    const normalized=code.replaceAll(prefix+'/', 'file:///app/').replaceAll(path+'/', '/app/')
      .replaceAll(path.replaceAll('/','\\\\')+'\\\\','/app/')
      .replaceAll(pathToFileURL(project).href+'/node_modules/', 'file:///app/node_modules/')
      .replaceAll(project+'/node_modules/', '/app/node_modules/')
    if(code!==normalized)return {code:normalized,map:null}
  }
}]}})
