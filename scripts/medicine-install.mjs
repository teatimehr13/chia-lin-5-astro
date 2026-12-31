// Stopped, local D1 stores only. Do not touch remote resources or seed an empty site.
import assert from 'node:assert/strict'
import { DatabaseSync, backup } from 'node:sqlite'
import { readFileSync, realpathSync, mkdtempSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { databaseFile } from './d1-install.mjs'

const root = resolve(import.meta.dirname,'..')
const active = "status='published' AND deleted_at IS NULL AND locale='zh-TW'"
// EmDash stores the translation group on BOTH sides of content_taxonomies.
// Keep the existing ID array as a read-through projection for catalogue queries,
// the editor list and sorting. A draft may carry an older copy: never promote it.
const projection = `(SELECT json_group_array(id) FROM (
  SELECT t.id FROM content_taxonomies a JOIN taxonomies t ON t.id=a.taxonomy_id
  WHERE a.collection='products' AND a.entry_id=ec_products.translation_group
    AND t.name='chia_medicine' ORDER BY t.sort_order,t.slug))`
const definition = `INSERT INTO _emdash_taxonomy_def_groups(id,name,hierarchical,collections)
  VALUES ('taxdef_chia_medicine','chia_medicine',1,'["products"]');
  INSERT INTO _emdash_taxonomy_defs(id,name,label,label_singular,hierarchical,collections,locale,translation_group)
  VALUES ('taxdef_chia_medicine','chia_medicine','藥品分類','藥品分類',1,'["products"]','zh-TW','taxdef_chia_medicine');`
const columns = '(id,name,slug,label,parent_id,locale,translation_group,sort_order)'
function syncTerms(op) {
  return `CREATE TRIGGER chia_medicine_term_${op} AFTER ${op} ON ec_product_categories
  BEGIN
    DELETE FROM taxonomies WHERE name='chia_medicine' AND id=NEW.translation_group
      AND (NEW.status<>'published' OR NEW.deleted_at IS NOT NULL);
    INSERT INTO taxonomies ${columns}
      SELECT NEW.translation_group,'chia_medicine',NEW.slug,NEW.title_zh,json_extract(NEW.parent,'$[0]'),
        'zh-TW',NEW.translation_group,coalesce(NEW.rank,2147483647)
      WHERE NEW.status='published' AND NEW.deleted_at IS NULL AND NEW.locale='zh-TW'
      ON CONFLICT(id) DO UPDATE SET slug=excluded.slug,label=excluded.label,
        parent_id=excluded.parent_id,sort_order=excluded.sort_order WHERE name='chia_medicine';
  END;`
}
function syncEntry(op,row) {
  return `CREATE TRIGGER chia_medicine_assignment_${op} AFTER ${op} ON content_taxonomies
    WHEN ${row}.collection='products' AND EXISTS(SELECT 1 FROM taxonomies WHERE id=${row}.taxonomy_id AND name='chia_medicine')
    BEGIN UPDATE ec_products SET categories=${projection} WHERE translation_group=${row}.entry_id; END;`
}
function install(db) {
  db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE')
  try {
    const count = sql => db.prepare('SELECT count(*) n FROM '+sql).get().n
    assert.equal(count('chia_reference_write'),0,'Unresolved writer')
    const existing=count("_emdash_taxonomy_defs WHERE name='chia_medicine'")
    if (!existing) {
      assert.equal(count('ec_products WHERE draft_revision_id IS NOT NULL'),0,'Review pending drafts first')
      assert.equal(count("taxonomies WHERE name='chia_medicine'"),0)
      assert.equal(count("ec_product_categories c JOIN taxonomies t ON c.translation_group=t.id OR c.translation_group=t.translation_group"),0)
      assert.ok(count('ec_product_categories WHERE '+active)>0 && count('ec_products')>0)
      db.exec(definition)
      db.exec(`INSERT INTO taxonomies ${columns}
        SELECT translation_group,'chia_medicine',slug,title_zh,json_extract(parent,'$[0]'),'zh-TW',translation_group,coalesce(rank,2147483647)
        FROM ec_product_categories WHERE ${active};
        INSERT INTO content_taxonomies(collection,entry_id,taxonomy_id)
        SELECT 'products',p.translation_group,j.value FROM ec_products p,json_each(p.categories) j;`)
      db.exec(syncTerms('INSERT')+syncTerms('UPDATE')+
        `CREATE TRIGGER chia_medicine_term_delete AFTER DELETE ON ec_product_categories
        BEGIN DELETE FROM taxonomies WHERE id=OLD.translation_group AND name='chia_medicine'; END;`+
        syncEntry('INSERT','NEW')+syncEntry('DELETE','OLD')+
        ['INSERT','UPDATE OF categories'].map((op,i)=>`
        CREATE TRIGGER chia_medicine_snapshot_${i} AFTER ${op} ON ec_products
        WHEN NEW.categories IS NOT (SELECT ${projection} FROM ec_products WHERE id=NEW.id)
        BEGIN UPDATE ec_products SET categories=${projection} WHERE id=NEW.id; END;`).join(''))
    }
    assert.equal(count("sqlite_schema WHERE type='trigger' AND name GLOB 'chia_medicine_*'"),7)
    const terms=count("taxonomies WHERE name='chia_medicine'")
    assert.equal(terms,count('ec_product_categories WHERE '+active))
    assert.equal(count(`ec_products WHERE categories IS NULL OR json_array_length(categories)<>json_array_length(${projection})
      OR EXISTS (SELECT value FROM json_each(categories) EXCEPT SELECT value FROM json_each(${projection}))`),0)
    assert.equal(count(`content_taxonomies a JOIN taxonomies t ON a.taxonomy_id=t.id WHERE a.collection='products'
      AND t.name='chia_medicine' AND t.parent_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM content_taxonomies p
        WHERE p.collection=a.collection AND p.entry_id=a.entry_id AND p.taxonomy_id=t.parent_id)`),0)
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    const assignments=count("content_taxonomies a JOIN taxonomies t ON a.taxonomy_id=t.id WHERE a.collection='products' AND t.name='chia_medicine'")
    db.exec('COMMIT')
    return {installed:!existing,products:count('ec_products'),terms,assignments}
  } finally { if(db.isTransaction) db.exec('ROLLBACK') }
}
export function installMedicine(project) {
  const db=new DatabaseSync(databaseFile(project))
  try { return install(db) } finally {db.close()}
}

if(import.meta.main) {
  assert.equal(process.argv[2],'--studio')
  const {id,key:fileKey}=JSON.parse(readFileSync(resolve(root,'.local/studio.json'),'utf8'))
  assert.match(id,/^full-[0-9a-f]{8}-[0-9a-f]{3}$/)
  const dir=resolve(root,'.local/db',id)
  const file=realpathSync.native(resolve(dir,fileKey))
  assert.ok(file.startsWith(dir+sep) && file.endsWith('.sqlite'))
  const guard=createServer().listen(4799,'127.0.0.1')
  await once(guard,'listening')
  try {
    const target=resolve(mkdtempSync(resolve(root,'.local/pre-medicine-')),'studio.sqlite')
    const source=new DatabaseSync(file,{readOnly:true})
    try { await backup(source,target) } finally {source.close()}
    const check=new DatabaseSync(target,{readOnly:true})
    try { assert.equal(check.prepare('PRAGMA integrity_check').get().integrity_check,'ok') } finally {check.close()}
    console.log('Backup',target)
    const db=new DatabaseSync(file)
    try { console.log(install(db)) } finally {db.close()}
  } finally {guard.close()}
}
