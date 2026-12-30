import type {APIRoute} from 'astro'
import {getCatalogue} from '../../site/catalogue'
import {clientCards} from '../../site/resolve'
import {readInput,limits} from '../../inquiry/preview'
export const prerender=false
const headers={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex','Referrer-Policy':'no-referrer'}
const validCode=(value:unknown):value is string=>typeof value==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/.test(value)
export const GET: APIRoute=async({url})=>{
  const lang=url.searchParams.get('lang')
  const keys=[...new Set(url.searchParams.getAll('code'))]
  if(!['zh','en'].includes(lang??'')||keys.length>limits.items||!keys.every(validCode))
    return new Response(null,{status:400,headers})
  const catalog=await getCatalogue(lang==='en'?'en':'zh',undefined,keys.length?keys:undefined)
  return Response.json(clientCards(catalog),{headers})
}

// Selection lookup has no side effects. A bounded body keeps product codes
// out of navigation URLs and access logs. Only public cards are returned.
export const POST: APIRoute=async({url,request})=>{
  const fail=(status:number)=>new Response(null,{status,headers})
  if(request.headers.get('origin')!==url.origin)return fail(403)
  if(request.headers.get('content-type')?.split(';')[0].trim()!=='application/json')return fail(415)
  const data=await readInput(request).catch(()=>null)
  if(data===undefined)return fail(413)
  if(url.search||!data||typeof data!=='object'||Object.keys(data).length!==2||
    !('lang' in data)||!('codes' in data))return fail(400)
  const {lang,codes}=data
  if((lang!=='zh'&&lang!=='en')||!Array.isArray(codes)||codes.length<1||codes.length>limits.items||
    !codes.every(validCode)||new Set(codes.map(code=>code.toUpperCase())).size!==codes.length)return fail(400)
  return Response.json(clientCards(await getCatalogue(lang,undefined,codes)),{headers})
}
