import { build } from 'astro'
import { realpathSync } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

// Astro resolves the real root (including on Windows mapped drives). Normalize
// generated file metadata at chunk render time, before final hashes are computed.
const path = realpathSync.native(process.cwd()).replaceAll('\\','/')
assert.ok(path.endsWith('/app') && process.env.CHIA_CLOUD_PROFILE && process.argv.includes('build'))
const prefix = pathToFileURL(path).href
// The serialized SSR manifest is generated after Vite's renderChunk.
// Limit the second hook to that one file-URL field in server modules.
const manifest = {
  name:'chia-lin-ci-manifest',
  hooks:{'astro:build:done':async () => {
    const chunks=join(path,'.cloudflare/output/v1/workers/default/bundle/chunks')
    const original='"absoluteServerDir":"'+prefix+'/'
    let hits=0
    for(const file of await readdir(chunks)) {
      if(!file.endsWith('.mjs')) continue
      const p=join(chunks,file), code=await readFile(p,'utf8')
      if(code.includes(original)){
        hits++
        await writeFile(p,code.replace(original,'"absoluteServerDir":"file:///app/'))
      }
    }
    assert.equal(hits,1,'Unexpected Astro manifest layout')
  }}
}
await build({integrations:[manifest],vite: {build: {sourcemap:false}, plugins:[{
  name:'chia-lin-ci-paths', apply:'build', enforce:'post',
  renderChunk(code) {
    const normalized = code.replaceAll(prefix+'/', 'file:///app/').replaceAll(path+'/', '/app/')
      .replaceAll(path.replaceAll('/','\\\\')+'\\\\','/app/')
    if (code !== normalized) return {code:normalized,map:null}
  }
}]}})
