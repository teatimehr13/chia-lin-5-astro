import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {upgradeStudio} from './settings-install.mjs'

test('settings upgrades back up once and repair missing widgets even with footer_menu',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'chia-settings-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'fixture.sqlite')
  const db=new DatabaseSync(file)
  try {
    db.exec(`
      CREATE TABLE _emdash_collections(id,slug,admin_config);
      INSERT INTO _emdash_collections VALUES('settings','site_settings',NULL);
      CREATE TABLE _emdash_fields(id,collection_id,slug,label,type,column_type,sort_order,widget);
      CREATE TABLE ec_site_settings(live_revision_id,draft_revision_id);
      INSERT INTO ec_site_settings VALUES('live','draft');
    `)
    for(const slug of ['title_zh','logo','phone','email','address','address_en','fax','navigation']){
      db.prepare("INSERT INTO _emdash_fields(collection_id,slug) VALUES('settings',?)").run(slug)
    }
    const widgets="widget='chia-lin-product-editor:settingText'"
    for(const count of [1,2]){
      // Reproduce the previous release with all 18 fields but no text widgets.
      if(count===2) db.exec('UPDATE _emdash_fields SET widget=NULL WHERE '+widgets)
      await upgradeStudio(file,dir)
      await upgradeStudio(file,dir)
      assert.equal(readdirSync(dir).filter(n=>n.startsWith('before-settings-')).length,count)
      assert.equal(db.prepare('SELECT count(*) n FROM _emdash_fields').get().n,18)
      assert.equal(db.prepare('SELECT count(*) n FROM _emdash_fields WHERE '+widgets).get().n,7)
      assert.equal(db.prepare("SELECT count(*) n FROM ec_site_settings WHERE live_revision_id='live' AND draft_revision_id='draft'").get().n,1)
    }
    // No settings missing, only the retired eight-product label remains.
    db.exec("INSERT INTO _emdash_collections VALUES('home','homepages',NULL)")
    db.exec("INSERT INTO _emdash_fields(collection_id,slug,label) VALUES('home','featured','精選品項（依順序顯示前八件）')")
    await upgradeStudio(file,dir)
    await upgradeStudio(file,dir)
    assert.equal(db.prepare("SELECT label FROM _emdash_fields WHERE collection_id='home'").get().label,'精選品項')
    assert.equal(readdirSync(dir).filter(n=>n.startsWith('before-settings-')).length,3)
    // A fully upgraded model still needs the four native admin preferences once.
    db.exec(`
      UPDATE _emdash_collections SET admin_config='{"listColumns":["phone"],"quickCreate":true}' WHERE slug='site_settings';
      UPDATE _emdash_collections SET admin_config='{"listColumns":[]}' WHERE slug='homepages';
      INSERT INTO _emdash_collections VALUES('pages','site_pages',NULL),
        ('p','products','{"listColumns":["code","nhi","rank","english_enabled"],"extra":"keep"}'),
        ('n','news','{"listColumns":["article_date","english_enabled"]}');
    `)
    await upgradeStudio(file,dir)
    await upgradeStudio(file,dir)
    assert.equal(readdirSync(dir).filter(n=>n.startsWith('before-settings-')).length,4)
    const admin=slug=>JSON.parse(db.prepare('SELECT admin_config FROM _emdash_collections WHERE slug=?').get(slug).admin_config)
    assert.deepEqual(admin('products'),{listColumns:['code','nhi','rank'],extra:'keep'})
    assert.deepEqual(admin('site_settings'),{listColumns:['phone'],quickCreate:false})
    assert.deepEqual(admin('homepages'),{listColumns:[],quickCreate:false})
    assert.deepEqual(admin('site_pages'),{quickCreate:false})
    assert.deepEqual(admin('news'),{listColumns:['article_date','english_enabled']})
    assert.equal(db.prepare("SELECT count(*) n FROM ec_site_settings WHERE live_revision_id='live' AND draft_revision_id='draft'").get().n,1)
  } finally { db.close() }
})
