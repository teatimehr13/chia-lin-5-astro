// Apply native field and collection settings only to a stopped local store. Never rewrite revisions.
import {DatabaseSync,backup} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
import {databaseFile} from './d1-install.mjs'
import seed from '../cms/seed.json' with {type:'json'}

// Only update the affected admin preferences. Never replace other collection settings.
function pendingAdmin(db) {
  const changes=[]
  const read=db.prepare('SELECT admin_config FROM _emdash_collections WHERE slug=?')
  for(const {slug,admin} of seed.collections){
    if(slug!=='products' && admin?.quickCreate!==false)continue
    const row=read.get(slug)
    if(!row)continue
    const current=JSON.parse(row.admin_config ?? '{}')
    assert(current && typeof current==='object' && !Array.isArray(current),slug+' admin_config')
    if(slug==='products'){
      if(current.listColumns!=null){
        assert(Array.isArray(current.listColumns),'products listColumns')
        if(!current.listColumns.includes('english_enabled'))continue
        current.listColumns=current.listColumns.filter(key=>key!=='english_enabled')
      }else current.listColumns=admin.listColumns
    }else{
      if(current.quickCreate===false)continue
      current.quickCreate=false
    }
    changes.push([JSON.stringify(current),slug,row.admin_config])
  }
  return changes
}

const fields = [
  ['title_zh'],['title_en','英文站名','string','settingText'],['logo'],['favicon','網站圖示','image'],['share_image','預設分享圖片','image'],
  ['intro_zh','中文網站簡介','text','settingText'],['intro_en','英文網站簡介','text','settingText'],
  ['phone'],['email'],['address',null,'string','settingText'],['address_en',null,'string','settingText'],['fax'],['navigation'],
  ['footer_menu','頁尾選單','string','footerMenu'],['footer_zh','中文頁尾文字','text','settingText'],['footer_en','英文頁尾文字','text','settingText'],
  ['copyright','版權資訊'],['social','社群連結','json','social']
]
const widgetName=name=>'chia-lin-product-editor:'+name
function pendingSettings(db) {
  const id=db.prepare("SELECT id FROM _emdash_collections WHERE slug='site_settings'").get().id
  const existing=db.prepare('SELECT slug,type,widget FROM _emdash_fields WHERE collection_id=?').all(id)
  assert(existing.every(r=>fields.some(([name])=>name===r.slug)))
  const oldFeatured=db.prepare("SELECT 1 FROM _emdash_fields WHERE slug='featured' AND label='精選品項（依順序顯示前八件）' AND collection_id IN (SELECT id FROM _emdash_collections WHERE slug='homepages')").get()
  if (!oldFeatured && existing.length===fields.length && fields.every(([slug,,,widget])=>!widget ||
    existing.some(f=>f.slug===slug && f.widget===widgetName(widget)))) return
  return {id,existing}
}
function migrate(db,{id,existing},changes) {
  db.exec('BEGIN IMMEDIATE')
  try {
    for(const change of changes){
      const result=db.prepare('UPDATE _emdash_collections SET admin_config=? WHERE slug=? AND admin_config IS ?').run(...change)
      assert.equal(result.changes,1,'Collection configuration changed during upgrade')
    }
    if(existing)db.prepare("UPDATE _emdash_fields SET label='精選品項' WHERE slug='featured' AND label='精選品項（依順序顯示前八件）' AND collection_id IN (SELECT id FROM _emdash_collections WHERE slug='homepages')").run()
    if(existing)fields.forEach(([key,label,type='string',widget],pos)=>{
      const field=existing.find(r=>r.slug===key)
      if (field) {
        if (label) assert.equal(field.type,type)
        if (widget) db.prepare('UPDATE _emdash_fields SET widget=? WHERE collection_id=? AND slug=?').run(widgetName(widget),id,key)
        db.prepare('UPDATE _emdash_fields SET sort_order=? WHERE collection_id=? AND slug=?').run(pos,id,key)
        return
      }
      assert(label)
      const column=type==='json'?'JSON':'TEXT'
      db.exec('ALTER TABLE ec_site_settings ADD COLUMN "'+key+'" '+column)
      const fid='07'+Array.from(randomBytes(24),n=>'0123456789ABCDEFGHJKMNPQRSTVWXYZ'[n%32]).join('')
      db.prepare('INSERT INTO _emdash_fields(id,collection_id,slug,label,type,column_type,sort_order,widget) VALUES(?,?,?,?,?,?,?,?)')
        .run(fid,id,key,label,type,column,pos,widget?widgetName(widget):null)
    })
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    db.exec('COMMIT')
  } catch(e) { db.exec('ROLLBACK'); throw e }
}
export function installSettings(project,includeFields=true) {
  const db=new DatabaseSync(databaseFile(project))
  try {
    const pending=includeFields && pendingSettings(db)
    const changes=pendingAdmin(db)
    if (pending || changes.length) migrate(db,pending||{},changes)
  } finally { db.close() }
}
export async function upgradeStudio(file,folder) {
  const db=new DatabaseSync(file)
  try {
    const pending=pendingSettings(db)
    const changes=pendingAdmin(db)
    if (!pending && !changes.length) return
    await backup(db,folder+'/before-settings-'+Date.now()+'.sqlite')
    migrate(db,pending||{},changes)
  } finally { db.close() }
}
