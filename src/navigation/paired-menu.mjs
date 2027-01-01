import { env } from 'cloudflare:workers'
import { pairItems, changes } from './menu-pair.mjs'

// EmDash's mutation routes can write only one language. The bilingual editor
// sends this explicit header after normal authentication and menu guards.
// Both native menus remain directly readable. Each paired change uses one
// SQL statement guarded by the exact snapshot on which it was calculated.
const marker='X-Chia-Menu'
const headers={'Cache-Control':'private, no-store'}
const reject=(status,message)=>Response.json({success:false,error:{code:'PAIRED_MENU',message}},{status,headers})
const changed=()=>reject(409,'選單已變更，請重新載入後再編輯。')
const snapshot=`SELECT json_group_array(json(row)) AS state FROM (
 SELECT json_object('name',m.name,'menuId',m.id,'id',i.id,'parentId',i.parent_id,
 'sortOrder',i.sort_order,'label',i.label,'translationGroup',i.translation_group,
 'type',i.type,'referenceCollection',i.reference_collection,'referenceId',i.reference_id,
 'customUrl',i.custom_url,'titleAttr',i.title_attr,'cssClasses',i.css_classes,'target',i.target) AS row
 FROM _emdash_menus m LEFT JOIN _emdash_menu_items i ON i.menu_id=m.id
 WHERE m.locale='zh-TW' AND m.name IN (?1,?2) ORDER BY m.name,i.parent_id,i.sort_order,i.id
)`
const writes={
  create:`INSERT INTO _emdash_menu_items
    (id,menu_id,parent_id,sort_order,type,reference_collection,reference_id,custom_url,
     label,target,css_classes,locale,translation_group)
    SELECT value->>'id',value->>'menuId',value->>'parentId',value->>'sortOrder',
     value->>'type',value->>'referenceCollection',value->>'referenceId',value->>'customUrl',
     value->>'label',value->>'target',value->>'cssClasses','zh-TW',value->>'translationGroup'
    FROM json_each(?3) WHERE (${snapshot})=?4`,
  update:`UPDATE _emdash_menu_items AS t SET label=value->>'label',target=value->>'target',
    css_classes=value->>'cssClasses',type=value->>'type',custom_url=value->>'customUrl',
    reference_collection=value->>'referenceCollection',reference_id=value->>'referenceId'
    FROM json_each(?3) WHERE t.id=value->>'id' AND (${snapshot})=?4`,
  reorder:`UPDATE _emdash_menu_items AS t SET parent_id=value->>'parentId',sort_order=value->>'sortOrder'
    FROM json_each(?3) WHERE t.id=value->>'id' AND (${snapshot})=?4`,
  remove:`DELETE FROM _emdash_menu_items WHERE id IN (SELECT value->>'id' FROM json_each(?3)) AND (${snapshot})=?4`
}
const revision=async state=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(state))),byte=>byte.toString(16).padStart(2,'0')).join('')
const id=()=>crypto.randomUUID()
const labelFor=slot=>slot==='header'?'主選單':'頁尾選單'
function readPair(state,slot) {
  const rows=JSON.parse(state),first=lang=>rows.find(r=>r.name===slot+'-'+lang)
  const ids=[first('zh')?.menuId,first('en')?.menuId]
  const [zh,en]=ids.map(key=>rows.filter(r=>r.menuId===key&&r.id))
  const pairs=ids.every(Boolean)?pairItems(zh,en):undefined
  const menu={name:slot+'-zh',id:ids[0],locale:'zh-TW',label:labelFor(slot),
    items:zh.map(r=>({...r,labelEn:pairs?.get(r.id)?.label??'',locale:'zh-TW'}))}
  if(!pairs)menu.pairProblem='中英文選單的項目、順序或階層不一致。請先由管理員核對原始資料，暫停雙語編輯。'
  return {menu,pairs,ids,zh}
}

export async function pairedMenu({url,request,locals}) {
  if(!request.headers.has(marker)||!url.pathname.startsWith('/_emdash/api/menus'))return
  const {method}=request
  if(!locals.user?.id||locals.user.role!==50||!locals.emdash?.db||
     request.headers.get('X-EmDash-Request')!=='1'||
     (method!=='GET'&&request.headers.get('origin')!==url.origin))
    return reject(403,'選單須由管理員編輯。')
  try{
    const db=env.DB.withSession('first-primary')
    const data=async (payload,state,status=200)=>Response.json({success:true,data:payload},
      {status,headers:{...headers,[marker]:await revision(state)}})
    const input=['POST','PUT'].includes(method)?await request.json().catch(()=>null):{}
    if(!input||typeof input!=='object')return reject(400,'選單內容格式不正確。')
    if(url.pathname==='/_emdash/api/menus'&&method==='POST'&&input.name==='footer-zh'){
      const zh=id(),en=id()
      const result=await db.prepare(`INSERT INTO _emdash_menus(id,name,label,locale,translation_group)
        SELECT value->>'id',value->>'name',value->>'label','zh-TW',value->>'id'
        FROM json_each(?) WHERE NOT EXISTS (SELECT 1 FROM _emdash_menus
          WHERE name IN ('footer-zh','footer-en') AND locale='zh-TW')`)
        .bind(JSON.stringify([{id:zh,name:'footer-zh',label:'中文頁尾選單'},{id:en,name:'footer-en',label:'英文頁尾選單'}])).run()
      if(result.meta.changes!==2)return changed()
      return Response.json({success:true,data:{id:zh,name:'footer-zh',locale:'zh-TW',label:'頁尾選單'}},{status:201,headers})
    }
    const match=url.pathname.match(/^\/_emdash\/api\/menus\/(header|footer)-zh(?:\/(items|reorder)(?:\/([a-zA-Z0-9_-]+))?)?$/)
    if(!match)return reject(400,'請從主選單或頁尾選單進入。')
    const [,slot,path,rowId]=match
    const name=slot+'-zh',other=slot+'-en'
    const select=db.prepare(snapshot).bind(name,other)
    const state=await select.first('state')
    const {menu,zh,pairs,ids}=readPair(state,slot)
    if(!path&&method==='GET')return data(menu,state)
    if(!pairs)return reject(409,menu.pairProblem)
    if(request.headers.get(marker)!==await revision(state))return changed()
    const op=path==='reorder'&&method==='POST'&&!rowId?'reorder':
      path==='items'&&!rowId&&method==='POST'?'create':
      path==='items'&&rowId&&method==='PUT'?'update':
      path==='items'&&rowId&&method==='DELETE'?'remove':null
    const rows=changes({zh,pairs,op,id:rowId,input,makeId:id})
    if(!rows?.length)return reject(422,'請核對中英文名稱、連結及上層項目。兩語連結不同時請保留原連結。')
    if(op==='create')rows.forEach((r,i)=>r.menuId=ids[i])
    const [result,after]=await db.batch([db.prepare(writes[op]).bind(name,other,JSON.stringify(rows),state),select])
    if(!result.meta.changes)return changed()
    const current=after.results[0].state
    const {items}=readPair(current,slot).menu
    return data(op==='remove'?{}:op==='reorder'?items:items.find(r=>r.id===rows[0].id),current,op==='create'?201:200)
  }catch{
    return reject(503,'無法確認選單狀態，請重新載入並核對中英文內容。')
  }
}
