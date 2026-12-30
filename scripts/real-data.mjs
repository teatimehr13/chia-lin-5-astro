import {DatabaseSync} from 'node:sqlite'
import {readFileSync,readdirSync,realpathSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import seed from '../cms/seed.json' with {type:'json'}
const root=resolve(import.meta.dirname,'..')
const digest=(s,kind='sha256')=>createHash(kind).update(s).digest('hex')
const safe=f=>{assert(realpathSync.native(f)===f);return f}
const idPattern=/^[A-Z0-9]{26}$/
export const actor='(SELECT id FROM users WHERE role=50 AND disabled=0)'
export function material(){
 const {id,key}=JSON.parse(readFileSync(safe(join(root,'.local/studio.json'))))
 assert.equal(id,'full-33530dfb-078')
 const base=safe(join(root,'.local/db',id)),file=safe(join(base,key))
 assert(file.startsWith(base+'\\v3\\d1\\')&&file.endsWith('.sqlite'))
 const db=new DatabaseSync(file,{readOnly:true})
 const q=s=>db.prepare(s).all()
 db.exec('BEGIN')
 const sets={media:[],revisions:[]},objects=[],fields={},chunks=[]
 const excl=q("SELECT id FROM ec_products WHERE code='123456' UNION ALL SELECT id FROM ec_product_categories WHERE slug='errr'").map(r=>r.id)
 assert.equal(excl.length,2)
 for(const c of seed.collections){
   const table='ec_'+c.slug
   assert(/^[a-z_]+$/.test(table))
   const cols=['id','slug','status','created_at','updated_at','published_at','version','live_revision_id','locale','translation_group',...c.fields.map(f=>f.slug)]
   assert(cols.every(k=>/^[a-z_0-9]+$/.test(k)))
   const content=q('SELECT '+cols.map(k=>'e."'+k+'"').join(',')+',r.data AS payload,r.created_at AS revision_time FROM '+table+" e JOIN revisions r ON e.live_revision_id=r.id AND r.entry_id=e.id AND r.collection='"+c.slug+"' WHERE e.status='published' AND e.deleted_at IS NULL AND e.scheduled_at IS NULL AND e.locale='zh-TW' ORDER BY e.id")
   sets[table]=[]
   for(const {payload,revision_time,...r} of content){
     if(excl.includes(r.id))continue
     const data=JSON.parse(payload)
     assert(Object.keys(data).every(k=>k==='_slug'||cols.slice(10).includes(k)))
     for(const k of cols.slice(10)){
       let v=data[k]
       if(v!==null&&typeof v==='object')v=JSON.stringify(v)
       assert(r[k]==v||r[k]==null&&v==='','unmatched publication')
     }
     assert(idPattern.test(r.id)&&idPattern.test(r.live_revision_id))
     sets[table].push(r)
     sets.revisions.push({id:r.live_revision_id,collection:c.slug,entry_id:r.id,data:payload,created_at:revision_time})
   }
 }
 assert(sets.ec_products.length===175&&sets.ec_product_categories.length===43&&sets.ec_news.length===6&&sets.revisions.length===231)
 sets._emdash_menus=q("SELECT id,name,label,created_at,updated_at,locale,translation_group FROM _emdash_menus ORDER BY id")
 sets._emdash_menu_items=q("SELECT id,menu_id,parent_id,sort_order,type,custom_url,label,created_at,locale,translation_group FROM _emdash_menu_items WHERE type='custom' AND custom_url LIKE '#%' ORDER BY id")
 assert(sets._emdash_menus.length===2&&sets._emdash_menu_items.length===12)
 const live=JSON.stringify(sets)
 assert(!excl.some(k=>live.includes(k)))
 const d=join(base,'v3/r2/miniflare-R2BucketObject')
 const files=readdirSync(d).filter(n=>/^[a-f0-9]{64}\.sqlite$/.test(n))
 assert.equal(files.length,1)
 const r2=new DatabaseSync(safe(join(d,files[0])),{readOnly:true})
 const blob=r2.prepare('SELECT blob_id FROM _mf_objects WHERE key=?')
 for(const m of q("SELECT id,filename,mime_type,size,width,height,alt,caption,storage_key,content_hash,created_at,status,blurhash,dominant_color,focal_x,focal_y FROM media WHERE status='ready' AND folder_id IS NULL ORDER BY id")){
   if(!live.includes(m.id))continue
   assert(idPattern.test(m.id)&&/^[A-Z0-9]{26}\.(jpg|webp|png)$/.test(m.storage_key)&&/^image\/(jpeg|webp|png)$/.test(m.mime_type))
   assert(!/[\\/:]/.test(m.filename))
   const {blob_id}=blob.get(m.storage_key)
   assert(/^[a-f0-9]{80}$/.test(blob_id))
   const bytes=readFileSync(safe(join(base,'v3/r2/chia-lin-local-site-media-1229/blobs',blob_id)))
   assert(bytes.length===m.size&&m.content_hash==='sha1:'+digest(bytes,'sha1'))
   objects.push({key:m.storage_key,bytes,md5:digest(bytes,'md5')})
   sets.media.push(m)
 }
 db.close();r2.close()
 assert.equal(objects.length,223)
 const photos=new Set(sets.media.map(m=>m.id))
 assert(sets.ec_products.every(p=>photos.has(JSON.parse(p.photo).id)))
 for(const [table,rows] of Object.entries(sets)){
   fields[table]=Object.keys(rows[0])
   let chunk=[]
   for(const r of rows){
     const data=JSON.stringify(r)
     assert(!/localhost|127\.0\.0\.1|\b[A-Z]:\\\\|Bearer |-----BEGIN |access_token|refresh_token|@example\.|<script|javascript:|https?:\/\//i.test(data))
     assert((data.match(/[\w.-]+@[\w.-]+\.[a-z]+/ig)||[]).every(v=>v===sets.ec_site_settings[0].email))
     if(Buffer.byteLength(JSON.stringify([...chunk,r]))>56000){chunks.push({table,data:JSON.stringify(chunk)});chunk=[]}
     chunk.push(r)
   }
   if(chunk.length)chunks.push({table,data:JSON.stringify(chunk)})
 }
 return {sets,objects,fields,chunks,hash:digest(JSON.stringify(chunks))}
}
if(import.meta.main){
 const {sets,objects,hash,chunks}=material()
 console.log({counts:Object.fromEntries(Object.entries(sets).map(([k,r])=>[k,r.length])),objects:objects.length,bytes:objects.reduce((n,x)=>n+x.bytes.length,0),hash,chunks:chunks.length})
}
