import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
export function stageNative(input,policy){
  assert.match(policy.team,/^[a-z0-9-]+\.cloudflareaccess\.com$/)
  assert.match(policy.audience,/^[0-9a-f]{64}$/)
  const helper=readFileSync(new URL('p6a-native-client.mjs',import.meta.url),'utf8').replaceAll('\r','')
  const start=helper.indexOf('function runSetup(){')
  const end=helper.indexOf('export function setupPage()')
  assert(start>0&&end>start)
  const server=(helper.slice(0,start)+helper.slice(end))
    .replace('runSetup.toString()',()=>JSON.stringify(helper.slice(start,end)))
    .replaceAll('export function ','function ')
  const source=input.toString('utf8')
  assert(source.includes('POST /_emdash/api/setup/admin/verify')&&source.includes('const denied = authBoundary(request,')&&source.includes('const run = async ()'))
  const snippet=[
    "const bound = await allowSetup(request,env)",
    "if(!bound)return Response.json({success:false,error:{code:'RESTRICTED_CHANNEL',stage:'access'}},{status:403,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex'}})",
    "request=bound",
    "const denied = authBoundary(request,"
  ].join('\n      ')
  const guard=[
    "if(denied)return denied",
    "request.headers.delete('x-chia-setup')",
    "if(url.pathname==='/_emdash/admin/setup')return setupPage()",
    "if(request.method==='POST'){",
    "  const db=(env as {DB:D1Database}).DB",
    "  const model=await db.prepare(\"SELECT (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*') AS tbl,(SELECT count(*) FROM users) AS users,(SELECT count(*) FROM credentials) AS creds,(SELECT count(*) FROM _emdash_collections) AS collections,(SELECT count(*) FROM _emdash_fields) AS fields,(SELECT count(*) FROM ec_products) AS products\").first()",
    "  const body=await request.clone().json()",
    "  if(model?.tbl!==82||model.users!==0||model.creds!==0||model.collections!==7||model.fields!==82||model.products!==0||",
    "     url.pathname==='/_emdash/api/setup'&&JSON.stringify(body)!==JSON.stringify({title:'Private test catalogue',includeContent:false})||",
    "     url.pathname==='/_emdash/api/setup/admin'&&JSON.stringify(body)!==JSON.stringify({email:'operator-6a@example.invalid',name:'Trial operator'})||",
    "     url.pathname.endsWith('/verify')&&(!body?.credential||Object.keys(body).length!==1))",
    "    return Response.json({success:false,error:{code:'SETUP_STATE'}},{status:409,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex'}})",
    "}",
    "const run = async ()"
  ].join('\n      ')
  return Buffer.from(server+'\nconst allowSetup=makeGate('+JSON.stringify(policy.team)+','+JSON.stringify(policy.audience)+')\n'+
    source.replace('const denied = authBoundary(request,',snippet).replace('const run = async ()',guard))
}
