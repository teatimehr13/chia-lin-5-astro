// Single-use exercise in an isolated synthetic catalogue. Callers enforce the
// expected status, supply the session only to api/upload, and never retry.
import {mediaKey, variant} from '../src/images/pictures.ts'
import sharp from 'sharp'

const ensure=(ok,label)=>{if(!ok)throw Error('Admin exercise stopped: '+label)}

export async function adminJourney({api,request,record,upload}){
  const code='SAMPLE-EDIT', slug='trial-edit', base='/content/products'
  const search=base+'?locale=zh-TW&limit=2&q='+code
  const data={code,title_zh:'樣品甲',title_en:'Trial A',english_enabled:true,categories:[],related:[]}
  let calls=0
  const once=async(fn,...args)=>{
    ensure(++calls<=30,'request limit')
    return fn(...args)
  }
  const cms=(...args)=>once(api,...args)
  const get=(...args)=>once(request,...args)
  const lookup=async lang=>{
    const response=await get('sample lookup '+lang,'/api/catalogue.json?lang='+lang+'&code='+code)
    const cards=response.json()
    ensure(Array.isArray(cards)&&cards.length<=1,'lookup')
    if(cards.length)ensure(cards[0].code===code&&cards[0].productId===product&&cards[0].selectionVersion,'identity')
    return cards[0]
  }

  // Refuse a repeat, including any recoverable rows in the dedicated collection.
  const match=await cms(search)
  ensure(match.items?.length===0&&!match.nextCursor,'already present')
  const trash=await cms(base+'/trash?limit=1')
  ensure(trash.items?.length===0&&!trash.nextCursor,'nonempty recycle bin')
  const created=await cms(base,'POST',{slug,locale:'zh-TW',data},201)
  const product=created.item?.id
  ensure(typeof product==='string'&&/^[0-9A-HJKMNP-TV-Z]{26}$/.test(product)&&
    !product.startsWith('01KEZZZZZZP6A')&&created.item.slug===slug&&created.item.data?.code===code,'creation')
  const path=base+'/'+product
  const checked=result=>{
    ensure(result.item?.id===product&&result.item.slug===slug&&result.item.data?.code===code&&
      typeof result._rev==='string'&&result._rev.trim(),'product snapshot')
    return result
  }
  const read=async()=>checked(await cms(path))
  const change=async(action,snapshot)=>checked(await cms(path+'/'+action,'POST',{_rev:snapshot._rev}))
  const edit=async(snapshot,fields)=>checked(await cms(path,'PUT',{_rev:snapshot._rev,data:fields}))
  const start=await read()
  ensure(!start.item.liveRevisionId&&start.item.status==='draft'&&start.item.data.title_zh===data.title_zh,'initial draft')
  const live=await change('publish',start)
  ensure(live.item.liveRevisionId&&!live.item.draftRevisionId,'first publication')
  const found=await cms(search)
  ensure(found.items?.length===1&&found.items[0].id===product&&!found.nextCursor,'search')
  const before=await lookup('zh')
  ensure(before?.title===data.title_zh,'initial public title')
  const pending=await edit(live,{title_zh:'演練退稿'})
  ensure(pending.item.draftRevisionId&&pending.item.data.title_zh==='演練退稿','draft for discard')
  const restored=await change('discard-draft',pending)
  ensure(!restored.item.draftRevisionId&&restored.item.liveRevisionId===live.item.liveRevisionId&&
    restored.item.data.title_zh===data.title_zh,'discard')
  await record('sample content',{created:true,searchMatches:1,discarded:true})

  // upload() contributes exactly one POST. Check anonymous access only when
  // the item is referenced by the second draft, and again after withdrawal.
  const {item,bytes}=await once(upload)
  const {url,id,width,height,filename}=item
  ensure(mediaKey.test(url)&&id&&width>=320&&height>0&&filename&&Buffer.isBuffer(bytes)&&bytes.length>0,'image input')
  const thumb=variant(url,320,85)
  const fields={title_zh:'樣品乙',title_en:'Trial B',photo:{provider:'local',id,url,width,height,filename}}
  const draft=await edit(restored,fields)
  ensure(draft.item.draftRevisionId&&draft.item.liveRevisionId===live.item.liveRevisionId&&
    restored._rev!==draft._rev,'second draft')
  await cms(path+'/publish','POST',{_rev:restored._rev},409)
  const still=await read()
  ensure(still._rev===draft._rev&&still.item.draftRevisionId===draft.item.draftRevisionId&&
    still.item.liveRevisionId===live.item.liveRevisionId&&still.item.data.photo?.id===id&&
    still.item.data.title_zh===fields.title_zh&&still.item.data.title_en===fields.title_en,'conflict state')
  await get('draft original',url,{status:404})
  await get('draft thumbnail',thumb,{status:404})
  const unchanged=await lookup('zh')
  ensure(unchanged?.selectionVersion===before.selectionVersion&&unchanged.title===before.title&&
    unchanged.photo===before.photo,'draft isolation')
  await record('sample draft',{stalePublish:409,unchanged:true,privateImages:2})

  const published=await change('publish',draft)
  ensure(published.item.liveRevisionId===draft.item.draftRevisionId&&!published.item.draftRevisionId,'approved revision')
  for(const lang of ['zh','en']){
    const card=await lookup(lang)
    ensure(card?.title===fields['title_'+lang]&&card.photo===url&&
      card.selectionVersion!==before.selectionVersion,'published card')
  }
  const file=await get('sample original',url)
  ensure(bytes.equals(file.bytes),'original bytes')
  const image=await get('sample thumbnail',thumb)
  const meta=await sharp(image.bytes).metadata()
  const tag=image.headers.get('etag')
  ensure(meta.format==='webp'&&meta.width===320&&/^image\/webp\b/i.test(image.headers.get('content-type'))&&tag,'thumbnail')
  await get('sample thumbnail revalidation',thumb,{headers:{'if-none-match':tag},status:304})
  await record('sample publication',{languages:2,versionChanged:true,originalBytes:bytes.length,
    webpBytes:image.bytes.length,width:meta.width,revalidated:true})

  // Leave this item and its media intact for a subsequent backup check.
  await change('unpublish',published)
  const withdrawn=await read()
  ensure(withdrawn.item.status==='draft'&&withdrawn.item.data.photo?.id===id,'retained sample')
  for(const lang of ['zh','en'])ensure(!await lookup(lang),'withdrawn catalogue')
  await get('withdrawn original',url,{status:404})
  await get('withdrawn thumbnail',thumb,{status:404})
  await get('withdrawn range',url,{status:404,headers:{Range:'bytes=0-4'}})
  await get('withdrawn revalidation',thumb,{status:404,headers:{'if-none-match':tag}})
  await record('sample withdrawal',{retained:true,hiddenLanguages:2,privateImages:2,calls})
}
