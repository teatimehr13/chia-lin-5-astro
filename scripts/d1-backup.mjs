// Run from this project. Never open 4B, the backup or prepared with SQLite.
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {basename, dirname, resolve} from 'node:path'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'

const root = resolve(import.meta.dirname,'..')
assert.equal(basename(root),'chia-lin-4d1-astro')
const tag = process.argv[2] || '4b'
assert.match(tag,/^[a-z0-9-]{1,24}$/)
const src = resolve(root,'../chia-lin-4b-astro/.local')
const local = resolve(root,'.local')
const source = resolve(src,'db/interactive')
const backup = resolve(local,'backup-'+tag)
const restored = resolve(local,'restored-'+tag)
const evidence = resolve(root,'evidence/4d1')
const hash = data => createHash('sha256').update(data).digest('hex')
const utc = () => new Date().toISOString()
const now = utc()
function scan(base, contents = true, key = '', rows = []) {
  const path = resolve(base,key)
  const st = fs.lstatSync(path,{bigint:true})
  if (st.isDirectory()) {
    for (const name of fs.readdirSync(path).sort()) scan(base,contents,key ? key+'/'+name : name,rows)
  } else {
    assert(st.isFile(), 'unexpected link or special file')
    rows.push(contents ? [key,Number(st.size),hash(fs.readFileSync(path))] : [key,String(st.size),String(st.mtimeNs),String(st.ctimeNs)])
  }
  return rows
}
const digest = rows => hash(JSON.stringify(rows))
function copy(from,to,rows) {
  fs.mkdirSync(to)
  for (const [key] of rows) {
    const dest = resolve(to,key)
    fs.mkdirSync(dirname(dest),{recursive:true})
    fs.copyFileSync(resolve(from,key),dest,fs.constants.COPYFILE_EXCL)
  }
  const check = digest(scan(to))
  assert.equal(check,digest(rows))
  return check
}
for (const path of [source,local,resolve(src,'prepared'),resolve(local,'prepared')]) {
  assert.equal(fs.realpathSync(path),path)
}
const meta = digest(scan(source,false))
await wait(2000)
assert.equal(meta,digest(scan(source,false)),'source changed during quiet interval')
const rows = scan(source)
const before = digest(rows)
assert.equal(meta,digest(scan(source,false)))
fs.mkdirSync(backup)
const raw = resolve(backup,'interactive')
const archived = copy(source,raw,rows)
const after = digest(scan(source))
assert.equal(after,before)
assert.equal(meta,digest(scan(source,false)))
const copiedAt = utc()
fs.writeFileSync(resolve(backup,'manifest.json'),JSON.stringify(rows,null,2))
fs.mkdirSync(restored)
const recovered = copy(raw,resolve(restored,'interactive'),rows)
const prepared = scan(resolve(src,'prepared'))
const preparedCopy = scan(resolve(local,'prepared'))
assert.equal(digest(prepared),digest(preparedCopy))
const info = {
  startedUTC:now, sourceCheckedUTC:copiedAt, endUTC:utc(), tag,
  quietMs:2000, sourceMetadataUnchanged:true,
  files:rows.length, bytes:rows.reduce((s,[,n])=>s+n,0),
  walFiles:rows.filter(([k])=>k.endsWith('-wal')).length,
  walBytes:rows.reduce((s,[k,n])=>s+(k.endsWith('-wal')?n:0),0),
  shmFiles:rows.filter(([k])=>k.endsWith('-shm')).length,
  sha256PathSizeContentManifest:{before, archived, after, recovered},
  prepared:{original:digest(prepared),copy:digest(preparedCopy),files:prepared.length},
  limit:'File observations only. No lock, coordinated snapshot, source SQLite connection or server access.'
}
fs.mkdirSync(evidence,{recursive:true})
assert.equal(fs.realpathSync(evidence),evidence)
fs.writeFileSync(resolve(evidence,'backup-'+tag+'.json'),JSON.stringify(info,null,2)+'\n',{flag:'wx'})
console.log(info)
