// Add native fields only to a stopped local store. Never rewrite revisions.
import {DatabaseSync,backup} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
import {databaseFile} from './d1-install.mjs'

const fields = [
  ['title_zh'],['title_en','英文站名'],['logo'],['favicon','網站圖示','image'],['share_image','預設分享圖片','image'],
  ['intro_zh','中文網站簡介','text'],['intro_en','英文網站簡介','text'],
  ['phone'],['email'],['address'],['address_en'],['fax'],['navigation'],
  ['footer_menu','頁尾選單','string','footerMenu'],['footer_zh','中文頁尾文字','text'],['footer_en','英文頁尾文字','text'],
  ['copyright','版權資訊'],['social','社群連結','json','social']
]
function migrate(db) {
  const id=db.prepare("SELECT id FROM _emdash_collections WHERE slug='site_settings'").get().id
  const existing=db.prepare('SELECT slug,type FROM _emdash_fields WHERE collection_id=?').all(id)
  assert(existing.every(r=>fields.some(([name])=>name===r.slug)))
  if (existing.length===fields.length) return
  db.exec('BEGIN IMMEDIATE')
  try {
    fields.forEach(([key,label,type='string',widget],pos)=>{
      const field=existing.find(r=>r.slug===key)
      if (field) {
        if (label) assert.equal(field.type,type)
        db.prepare('UPDATE _emdash_fields SET sort_order=? WHERE collection_id=? AND slug=?').run(pos,id,key)
        return
      }
      assert(label)
      const column=type==='json'?'JSON':'TEXT'
      db.exec('ALTER TABLE ec_site_settings ADD COLUMN "'+key+'" '+column)
      const fid='07'+Array.from(randomBytes(24),n=>'0123456789ABCDEFGHJKMNPQRSTVWXYZ'[n%32]).join('')
      db.prepare('INSERT INTO _emdash_fields(id,collection_id,slug,label,type,column_type,sort_order,widget) VALUES(?,?,?,?,?,?,?,?)')
        .run(fid,id,key,label,type,column,pos,widget?'chia-lin-product-editor:'+widget:null)
    })
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    db.exec('COMMIT')
  } catch(e) { db.exec('ROLLBACK'); throw e }
}
export function installSettings(project) {
  const db=new DatabaseSync(databaseFile(project))
  try { migrate(db) } finally { db.close() }
}
export async function upgradeStudio(file,folder) {
  const db=new DatabaseSync(file)
  try {
    if (db.prepare("SELECT 1 FROM pragma_table_info('ec_site_settings') WHERE name='footer_menu'").get()) return
    await backup(db,folder+'/before-settings-'+Date.now()+'.sqlite')
    migrate(db)
  } finally { db.close() }
}
