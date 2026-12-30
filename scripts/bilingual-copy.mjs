import {readFileSync,writeFileSync,realpathSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {createHash,randomBytes} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {material} from './real-data.mjs'
import assert from 'node:assert/strict'
const root=resolve(import.meta.dirname,'..')
const file=join(root,'.local/p6a-control/chia-lin-trial-p6a-bilingual-copy.json')
const hash=x=>createHash('sha256').update(x).digest('hex')
const topics={shipping:'Shipping notices',guide:'How-to guides',website:'Website announcements'}
const services={
 stock:'As a GDP-certified distributor, we help hospitals, clinics and pharmacies source prescription medicines, ointments and injections.',
 nutrition:'We supply pharmacies and retailers with health supplements in a range of formulations, dosage forms and package sizes.',
 sachets:'We supply foods for weight management. Contact us about our range and supply terms.',
 lab:'We help brands plan formulations, dosage forms and packaging, and arrange production with PIC/S-compliant manufacturers.'
}
const offices={
 Taichung:['For purchases in Taichung and central Taiwan, please contact our headquarters.','For orders in central Taiwan, contact our Sanchong headquarters.'],
 Kaohsiung:['For distribution partnerships in Kaohsiung and southern Taiwan, please contact our headquarters.','For partnerships in southern Taiwan, contact our Sanchong headquarters.']
}
function id(){
 let value=BigInt(Date.now())<<80n | BigInt('0x'+randomBytes(10).toString('hex')),s=''
 for(let i=0;i<26;i++){s='0123456789ABCDEFGHJKMNPQRSTVWXYZ'[Number(value&31n)]+s;value>>=5n}
 return s
}
function prepare(){
 const {sets,hash:before}=material()
 assert(before==='ceac2e36925e6f066c4e346b50d61089c2beb3bead3f51d7e20a2295c47b7349')
 const changes=[]
 for(const {collection:c,entry_id:entry,id:live,data} of sets.revisions){
   if(!['news','news_categories','homepages'].includes(c))continue
   const row=sets['ec_'+c].find(x=>x.id===entry)
   const d=JSON.parse(data),patch={}
   if(c==='homepages'){
     Object.assign(patch,{
       heading_en:'Reliable supply,\nlasting trust.',
       summary_en:'For over 20 years, Chia Lin has supplied medicines to hospitals, clinics and pharmacies.',
       about_1_en:'Founded in 2002, Chia Lin Pharmaceuticals is based in Sanchong, New Taipei City, with offices in Taichung and Kaohsiung.',
       about_2_en:'We distribute products from Taiwanese pharmaceutical and biotech companies to hospitals, clinics and pharmacies across Taiwan. We also work with manufacturers to develop our own generic medicines.',
       about_button_text_en:'View our locations',
       services:d.services.map(x=>({...x,eyebrow_en:x.eyebrow_zh,summary_en:services[x.art]})),
       regions:d.regions.map((x,i)=>i?{...x,description_en:offices[x.city_en][0],short_en:offices[x.city_en][1]}:{...x,city_en:'Sanchong'})
     })
     assert(patch.services.length===4&&patch.services.every(x=>x.summary_en)&&patch.regions.length===3)
   }else if(c==='news_categories'){
     if(d.title_en)continue
     assert(topics[row.slug]);patch.title_en=topics[row.slug]
   }else{
     for(const lang of ['zh','en']){
       const key='body_'+lang,blocks=structuredClone(d[key])
       assert(blocks[0].children[0].text.startsWith(lang==='zh'?'這是示範文章':'This is a sample post'))
       assert(blocks[1].children[0].text.startsWith(lang==='zh'?'消息請到後台':'To publish news'))
       if(blocks.length===3)assert(row.slug==='article-2729'&&blocks[1].children[1].text==='55688'&&!blocks[2].children[0].text)
       blocks[1].children=[{...blocks[1].children[0],text:lang==='zh'?'消息列表會顯示發布日期、標題和摘要。':'The news list shows the publication date, headline and summary.'}]
       patch[key]=blocks.slice(0,2)
     }
   }
   changes.push({c,entry,live,slug:row.slug,version:row.version,data,patch,next:id()})
 }
 assert.equal(changes.length,10)
 const raw=JSON.stringify(changes)
 writeFileSync(file,raw,{flag:'wx',mode:0o600})
 console.log('reviewed',changes.length,hash(raw))
}
export function migration(local=false,group='all'){
 assert.equal(realpathSync.native(file),file)
 const raw=readFileSync(file,'utf8')
 assert(hash(raw)==='0d75af0127fe313d2b03c305c636f9a0a6e695ecbc4afecb44f37bdcfb51ab4e')
 assert(['all','home','news'].includes(group))
 const changes=JSON.parse(raw).filter(x=>group==='all'||(group==='home')===(x.c==='homepages'))
 const collections=group==='home'?"'homepages'":group==='news'?"'news_categories','news'":"'homepages','news_categories','news'"
 const guard=check=>"SELECT CASE WHEN ("+check+") THEN 1 ELSE json('blocked') END AS ok"
 const clear=guard("(SELECT count(*) FROM chia_reference_write)=0 AND (SELECT count(*) FROM _emdash_entry_locks WHERE collection IN ("+collections+") AND julianday(expires_at)>julianday('now'))=0 AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)")
 const before=[clear],write=[],verify=[clear]
 for(const {c,entry,live,slug,version,data,patch,next} of changes){
   assert(['news_categories','news','homepages'].includes(c))
   const t='ec_'+c,keys=Object.keys(patch)
   const pending=local&&slug==='article-2729'
   const equal=keys.map(k=>'e.'+k+' IS ?').join(' AND ')
   const cond="e.id=? AND e.slug=? AND e.status='published' AND e.deleted_at IS NULL AND e.scheduled_at IS NULL AND e.draft_revision_id IS "+(pending?'NOT NULL':'NULL')+" AND e.version=? AND r.id=? AND r.collection=? AND r.entry_id=e.id AND r.data=? AND "+equal
   const check=guard('EXISTS(SELECT 1 FROM '+t+' e JOIN revisions r ON r.id=e.live_revision_id WHERE '+cond+')')
   const val=v=>v==null?null:typeof v==='object'?JSON.stringify(v):v
   const orig=JSON.parse(data),result=JSON.stringify({...orig,...patch})
   const values=keys.map(k=>val(patch[k]))
   before.push({sql:check,params:[entry,slug,version,live,c,data,...keys.map(k=>val(orig[k]))]})
   write.push({sql:"INSERT INTO revisions(id,collection,entry_id,data,author_id,created_at) SELECT ?,collection,entry_id,?,author_id,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM revisions WHERE id=?",params:[next,result,live]})
   write.push({sql:'UPDATE '+t+' SET '+keys.map(k=>k+'=?').join(',')+",version=version+1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),live_revision_id=? WHERE id=? AND version=? AND live_revision_id=?",params:[...values,next,entry,version,live]})
   verify.push({sql:check,params:[entry,slug,version+1,next,c,result,...values]})
 }
 return {before,write,verify}
}
if(import.meta.main){
 const mode=process.argv[2]
 if(mode==='prepare')prepare()
 else{
   assert(['local','test'].includes(mode))
   const {id,key}=JSON.parse(readFileSync(join(root,'.local/studio.json')))
   const base=join(root,'.local/db/full-33530dfb-078'),path=join(base,key)
   assert(id==='full-33530dfb-078'&&path.startsWith(base+'\\v3\\d1\\')&&realpathSync.native(path)===path)
   const src=new DatabaseSync(path,{readOnly:true})
   const db=mode==='test'?new DatabaseSync(':memory:'):new DatabaseSync(path)
   if(mode==='test'){
     for(const t of ['revisions','ec_homepages','ec_news_categories','ec_news','chia_reference_write','_emdash_entry_locks']){
        db.exec(src.prepare('SELECT sql FROM sqlite_schema WHERE name=?').get(t).sql)
        if(t==='revisions'||t.startsWith('ec_'))for(const row of src.prepare('SELECT * FROM '+t).all()){
          db.prepare('INSERT INTO '+t+' VALUES ('+Object.keys(row).map(()=>'?').join(',')+')').run(...Object.values(row))
        }
     }
   }
   src.close()
   const {before,write,verify}=migration(true)
   db.exec('PRAGMA busy_timeout=3000; BEGIN IMMEDIATE')
   try{
     const draft=()=>db.prepare("SELECT draft_revision_id FROM ec_news WHERE slug='article-2729'").get().draft_revision_id
     const pending=draft()
     let index=0
     for(const x of [...before,...write,...verify]){
       index++
       try{
         const {sql,params=[]}=typeof x==='string'?{sql:x}:x
         if(sql.startsWith('SELECT'))assert.equal(db.prepare(sql).get(...params).ok,1)
         else assert.equal(db.prepare(sql).run(...params).changes,1)
       }catch(e){console.log('check',index,e.code);throw e}
     }
     assert(pending&&pending===draft())
     db.exec(mode==='test'?'ROLLBACK':'COMMIT')
     console.log(mode,index,'checks and writes, prior revisions and draft preserved')
   }finally{db.close()}
 }
}
