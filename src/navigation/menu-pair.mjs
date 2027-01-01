// The original migration created two zh-TW menus. Never pair by display
// text, which is independently editable. Match the hierarchy and destinations
// before changing either side. Keep both sets of native IDs and metadata.
export function pairItems(zh, en) {
  if (zh.length!==en.length) return
  const pairs=new Map(), byEnglish=new Map(en.map(row=>[row.translationGroup,row]))
  const walk=(a,b)=>{
    const siblings=(items,parent)=>items.filter(i=>i.parentId===parent).sort((i,j)=>i.sortOrder-j.sortOrder)
    const left=siblings(zh,a), right=siblings(en,b)
    if (left.length!==right.length) return false
    return left.every((row,index)=>{
      const other=right[index]
      if(pairs.has(row.id)||row.sortOrder!==other.sortOrder||row.type!==other.type)return false
      const mapped=row.translationGroup&&byEnglish.get(row.translationGroup)
      if(mapped&&mapped.id!==other.id)return false
      if(row.referenceCollection!==other.referenceCollection||row.referenceId!==other.referenceId)return false
      // A legacy link can have locale-specific destinations. Don't pair a
      // shuffled list just because the row counts still happen to agree.
      if(!mapped&&row.customUrl!==other.customUrl&&
         (right.some(r=>r.customUrl===row.customUrl)||left.some(l=>l.customUrl===other.customUrl)))return false
      pairs.set(row.id,other)
      return walk(row.id,other.id)
    })
  }
  return walk(null,null)&&pairs.size===zh.length ? pairs : undefined
}

export function menuHref(value) {
  if(typeof value!=='string'||value.length>2048||/[\\\u0000-\u001f\u007f]/.test(value))return false
  if(/^(https?:\/\/|mailto:|tel:)/i.test(value))return URL.canParse(value)
  return /^(\/(?!\/)|#)/.test(value)
}

const itemKeys=['type','referenceCollection','referenceId','customUrl']
const destinations=['products','product_categories','news','news_categories']
function target(input) {
  const {type,customUrl,referenceCollection,referenceId}=input
  if(type==='custom'&&menuHref(customUrl))return {type,customUrl,referenceCollection:null,referenceId:null}
  if(type==='collection'&&destinations.includes(referenceCollection)&&
    typeof referenceId==='string'&&/^[a-zA-Z0-9_-]{1,120}$/.test(referenceId))
    return {type,referenceCollection,referenceId,customUrl:null}
}
const text=v=>typeof v==='string'&&v.trim().length>0&&v.length<=500&&!/[\x00-\x1f]/.test(v)
const siblingOrder=(items,parent)=>1+Math.max(-1,...items.filter(i=>i.parentId===parent).map(i=>i.sortOrder))
function edited(input,a,b) {
  if(!text(input.label)||!text(input.labelEn))return
  const shared={}
  if(input.type!==undefined){
    const next=target(input)
    if(!next)return
    if(a && itemKeys.some(key=>a[key]!==b[key]))return
    Object.assign(shared,next)
  }else if(!a || itemKeys.some(k=>Object.hasOwn(input,k)))return
  if(input.target!==undefined){
    if(!['_blank',''].includes(input.target))return
    shared.target=input.target
  }
  if(input.cssClasses!==undefined){
    if(typeof input.cssClasses!=='string'||input.cssClasses.length>1000)return
    shared.cssClasses=input.cssClasses
  }
  return [{...a,...shared,label:input.label.trim()},{...b,...shared,label:input.labelEn.trim()}]
}

// Produce a complete, validated change set. In particular, only reorder
// existing items, never accept parent/child edges from another menu.
export function changes({zh,pairs,op,id,input,makeId}) {
  const row=zh.find(i=>i.id===id)
  if(id&&!row)return
  if (op==='create') {
    const value=edited(input)
    if(!value)return
    const parent=input.parentId??null
    if(parent!==null&&!pairs.has(parent))return
    // Match the three levels of the native EmDash tree.
    let depth=0
    for(let p=parent;p;p=zh.find(r=>r.id===p).parentId)if(++depth>=3)return
    const order=siblingOrder(zh,parent), group=makeId()
    return value.map((r,n)=>({...r,id:n?makeId():group,translationGroup:group,
      sortOrder:order,parentId:n&&parent?pairs.get(parent).id:parent}))
  }
  if(op==='update'&&row)return edited(input,row,pairs.get(row.id))
  if(op==='remove'&&row){
    const removed=new Set([row.id])
    for(const parent of removed)for(const item of zh)if(item.parentId===parent)removed.add(item.id)
    return zh.filter(r=>removed.has(r.id)).flatMap(r=>[r,pairs.get(r.id)])
  }
  if(op==='reorder'){
    if(!Array.isArray(input.items)||input.items.length!==zh.length)return
    const order=new Map(),seen=new Set()
    for(const item of input.items){
      const {id,parentId,sortOrder}=item||{}
      const place=JSON.stringify([parentId,sortOrder])
      if(!pairs.has(id)||order.has(id)||parentId!==null&&!pairs.has(parentId)||
        !Number.isSafeInteger(sortOrder)||sortOrder<0||seen.has(place))return
      order.set(id,{parentId,sortOrder})
      seen.add(place)
    }
    for(const id of order.keys()){
      const chain=new Set()
      for(let p=id;p;p=order.get(p).parentId){
        if(chain.has(p)||chain.size>=3)return
        chain.add(p)
      }
    }
    return zh.flatMap(r=>{
      const {parentId,sortOrder}=order.get(r.id)
      return [{...r,parentId,sortOrder},{...pairs.get(r.id),parentId:parentId&&pairs.get(parentId).id,sortOrder}]
    })
  }
}
