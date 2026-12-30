import {actor,material} from './real-data.mjs'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
export const stage='cl_preview_input_6a'
export const backup=t=>'cl_before_real_'+t
export function plan({sets,fields,chunks}){
 const tables=Object.keys(sets)
 assert(tables.length===11&&tables.every(t=>/^(media|revisions|ec_[a-z_]+|_emdash_menu_items|_emdash_menus)$/.test(t)))
 const stageSQL='CREATE TABLE IF NOT EXISTS '+stage+' (part INTEGER PRIMARY KEY, source TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)))'
 const load=chunks.map(({table,data},i)=>({sql:'INSERT INTO '+stage+'(part,source,payload) VALUES (?,?,?) ON CONFLICT(part) DO NOTHING',params:[i,table,data]}))
 const readChunks='SELECT part,source,payload FROM '+stage+' ORDER BY part'
 const guard=expr=>"SELECT CASE WHEN ("+expr+") THEN 1 ELSE json('blocked') END AS checked"
 const right=guard("(SELECT COUNT(*) FROM users WHERE disabled=0 AND role=50)=1 AND (SELECT count(*) FROM credentials)=1 AND (SELECT count(*) FROM chia_reference_write)=0 AND (SELECT count(*) FROM pragma_foreign_key_check)=0")
 const old=guard("(SELECT count(*) FROM ec_products)=176 AND (SELECT count(*) FROM ec_products WHERE slug GLOB 'trial-product-*' AND status='published')=175 AND (SELECT count(*) FROM ec_products WHERE code='SAMPLE-EDIT' AND status='draft')=1 AND (SELECT count(*) FROM media WHERE filename='sample-colour.jpg')=1 AND (SELECT count(*) FROM media)=1 AND (SELECT count(*) FROM revisions)=236")
 const cols=t=>fields[t].map(k=>'"'+k+'"').join(',')
 const rows=t=>fields[t].map(k=>"json_extract(x.value,'$."+k+"')").join(',')
 const from=t=>' FROM '+stage+" s, json_each(s.payload) x WHERE s.source='"+t+"'"
 const valid=t=>guard('(SELECT COUNT(*) FROM '+t+')='+sets[t].length+' AND NOT EXISTS(SELECT '+cols(t)+' FROM '+t+' EXCEPT SELECT '+rows(t)+from(t)+')')
 const verify=[right,...tables.map(valid)]
 const write=t=>{
   const by=t.startsWith('_emdash_')?'':',author_id'
   return 'INSERT INTO '+t+'('+cols(t)+by+') SELECT '+rows(t)+(by?','+actor:'')+from(t)
 }
 const clear=[...tables].reverse().map(t=>'DELETE FROM '+t)
 const preserve=t=>'CREATE TABLE '+backup(t)+' AS SELECT * FROM '+t
 const swap=[right,old,guard('(SELECT count(*) FROM '+stage+')='+chunks.length),...tables.map(preserve),...clear,...tables.map(write),...verify]
 const restore=[...verify,...clear,...tables.map(t=>'INSERT INTO '+t+' SELECT * FROM '+backup(t)),right,old]
 return {stageSQL,readChunks,load,swap,verify,restore,old}
}
if(import.meta.main){
 const data=material()
 const {stageSQL,load,verify,swap}=plan(data)
 const root=resolve(import.meta.dirname,'..'),{id,key}=JSON.parse(readFileSync(join(root,'.local/studio.json')))
 const origin=new DatabaseSync(join(root,'.local/db',id,key),{readOnly:true})
 const db=new DatabaseSync(':memory:')
 for(const t of Object.keys(data.sets))db.exec(origin.prepare('SELECT sql FROM sqlite_schema WHERE name=?').get(t).sql)
 origin.close()
 db.exec('CREATE TABLE media_folders(id TEXT PRIMARY KEY)')
 db.exec('CREATE TABLE users(id TEXT,role INT,disabled INT);INSERT INTO users VALUES ("test",50,0);CREATE TABLE credentials(id TEXT);INSERT INTO credentials VALUES (1);CREATE TABLE chia_reference_write(id INTEGER);'.replace('"test"',"'example'"))
 db.exec(stageSQL)
 for(const x of load)db.prepare(x.sql).run(...x.params)
 for(const s of swap.filter(s=>s.startsWith('INSERT INTO ')))db.exec(s)
 for(const s of verify)assert.equal(db.prepare(s).get().checked,1)
 console.log('Local projection verified',verify.length,'checks',swap.length,'queries',JSON.stringify(swap).length)
}
