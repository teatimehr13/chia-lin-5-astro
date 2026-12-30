// Public GET only. Never log cookies, editor identities or raw media payloads.
import { DatabaseSync } from 'node:sqlite'
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { roles, variant } from '../src/images/pictures.ts'

const start = new Date()
const before = 'http://localhost:4501', after = 'http://localhost:4601'
const directory = 'evidence/4b/images'
await mkdir(directory, {recursive:true})
const rows = []
const dbRoot = '.local/phase34/v3/d1/miniflare-D1DatabaseObject/'
for (const file of await readdir(dbRoot)) {
  if (!/^[a-f0-9]{64}\.sqlite$/.test(file)) continue
  const db = new DatabaseSync(dbRoot + file, {readOnly:true})
  try {
    if (!db.prepare("SELECT name FROM sqlite_master WHERE name='media'").get()) continue
    rows.push(...db.prepare("SELECT storage_key,filename,size,width,height FROM media WHERE status='ready' AND mime_type LIKE 'image/%' ORDER BY storage_key").all())
  } finally { db.close() }
}
assert.ok(rows.length >= 223)
const limits = {banner:300000, portrait:150000, card:80000, detail:200000, zoom:400000,
  content:250000, scenery:250000, story:250000, news:100000}
const inspect = async bytes => {
  const {width,height,format} = await sharp(bytes).metadata()
  return {width,height,format,bytes:bytes.length}
}
const hash = data => createHash('sha256').update(data).digest('hex')
async function get(origin, path) {
  const response = await fetch(origin + path, {redirect:'error',signal:AbortSignal.timeout(30000)})
  assert.equal(response.status, 200, response.status + ' ' + path)
  return Buffer.from(await response.arrayBuffer())
}
const files = []
for (const root of ['mix', 'optimized']) {
  for (const name of (await readdir('public/' + root, {recursive:true})).sort()) {
    if (!/\.(?:png|jpe?g|webp|avif|ico|svg|gif)$/i.test(name)) continue
    const url = '/' + root + '/' + name.replaceAll('\\', '/')
    const bytes = await readFile('public' + url)
    const info = name.endsWith('.ico') ? {format:'ico',bytes:bytes.length} : await inspect(bytes)
    files.push({url,...info,sha256:hash(bytes)})
  }
}
const results = []
let index = 0
async function worker() {
  while (index < rows.length) {
    const row = rows[index++]
    const original = '/_emdash/api/media/file/' + row.storage_key
    const [a,b] = await Promise.all([get(before, original),get(after, original)])
    assert.equal(a.length,row.size)
    assert.equal(hash(a),hash(b))
    const dimensions = await inspect(a)
    const item = {original,file:row.filename,sha256:hash(a),...dimensions,variants:[]}
    const type = /-mobile\.webp$/.test(row.filename) ? ['portrait'] :
      /^(briefing|family|consult|park|partners)\.webp$/.test(row.filename) ? ['banner'] :
      /^(dispatch|picking)\./.test(row.filename) ? ['content'] : ['card','detail','zoom']
    const requests = new Map()
    for (const role of type) {
      const {widths,quality} = roles[role]
      for (const width of widths) {
        const path = variant(original,width,quality)
        if (!requests.has(path)) requests.set(path,await inspect(await get(after,path)))
        const result = requests.get(path)
        assert.equal(result.format,'webp')
        assert.ok(result.width <= width && result.width <= dimensions.width)
        item.variants.push({role,requested:width,...result,over:result.bytes > limits[role]})
      }
    }
    results.push(item)
    if (results.length % 50 === 0) console.log(results.length + ' / ' + rows.length)
  }
}
await Promise.all([worker(),worker()])
results.sort((a,b)=>a.original.localeCompare(b.original))
const oversized = results.flatMap(item => item.variants.filter(v=>v.over).map(v=>({file:item.file,...v})))
console.log({images:results.length,files:files.length,oversized})
await writeFile(directory + '/inventory.json',JSON.stringify({
  start, finish:new Date(), before,after, limits, identicalOriginals:results.length,
  totalBytes:results.reduce((n,item)=>n+item.bytes,0), files, oversized, results
},null,2))
