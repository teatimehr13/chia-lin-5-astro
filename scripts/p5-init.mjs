// Emit only the application-owned DDL. No data statements, login or remote execution.
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { validateSeed } from 'emdash/seed'
import seed from '../cms/seed.json' with {type:'json'}

const base=resolve(import.meta.dirname,'..')
export const startupSQL = ['cms/start.sql','src/images/access.sql','src/inquiry/schema.sql']
  .map(file=>readFileSync(resolve(base,file),'utf8').trim()+'\n').join('\n')
export const startupHash=createHash('sha256').update(startupSQL).digest('hex')
export function checkInit(){
  assert.deepEqual(Object.keys(seed).sort(),['collections','defaultLocale','meta','settings','version'])
  assert.equal(seed.defaultLocale,'zh-TW')
  assert.equal(validateSeed(seed).valid,true)
  assert.deepEqual(seed.collections.map(c=>c.slug),['products','product_categories','site_settings','homepages','site_pages','news','news_categories'])
  const fields=seed.collections.flatMap(c=>c.fields)
  assert.equal(fields.length,82)
  assert.equal(fields.filter(f=>f.type==='reference').length,0)
  assert.equal(fields.filter(f=>f.type==='json'&&f.widget?.startsWith('chia-lin-product-editor:')&&JSON.stringify(f.defaultValue)==='[]').length,4)
  assert.ok(seed.collections.every(c=>!c.content && !c.entries && !c.items))
  const queries=startupSQL.replace(/^--.*$/gm,'').split(';').map(q=>q.trim()).filter(Boolean)
  assert.equal(queries.length,7)
  for (const query of queries) assert.match(query,/^CREATE (?:TABLE|(?:UNIQUE )?INDEX) IF NOT EXISTS (?:cl_|chia_)/)
  return {collections:7,fields:fields.length,statements:queries.length,sha256:startupHash}
}
if (import.meta.main){
  const meta=checkInit()
  const dir=resolve(base,'.local','init-'+startupHash.slice(0,12))
  mkdirSync(dir,{recursive:true})
  const file=resolve(dir,'site.sql')
  if (!existsSync(file)) writeFileSync(file,startupSQL,{flag:'wx'})
  assert.equal(readFileSync(file,'utf8'),startupSQL)
  console.log(meta, '.local/init-'+startupHash.slice(0,12)+'/site.sql')
}
