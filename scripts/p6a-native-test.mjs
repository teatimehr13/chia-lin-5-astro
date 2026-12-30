// Offline synthetic verification. No real browser session, identity or Cloudflare calls.
import assert from 'node:assert/strict'
import {makeGate,setupPage} from './p6a-native-client.mjs'
import {authBoundary} from '../src/security/auth.mjs'
import {generateKeyPair,SignJWT} from 'jose'
import {randomBytes} from 'node:crypto'
import {chromium} from 'playwright'
import {createServer} from 'node:http'
const {privateKey,publicKey}=await generateKeyPair('RS256')
const team='test.cloudfl'+'areaccess.com',audience='a'.repeat(64)
const verify=makeGate(team,audience,publicKey)
const origin='https://test.example.invalid',base=origin+'/_emdash/'
const now=Math.floor(Date.now()/1000)
const token=(changes={})=>new SignJWT({iss:'https://'+team,sub:'sample',type:'app',iat:now,exp:now+200,
 email:'contact@example.invalid',aud:[audience],...changes}).setProtectedHeader({alg:'RS256'}).sign(privateKey)
const env={CHIA_SETUP_SECRET:randomBytes(32).toString('hex'),CHIA_SETUP_UNTIL:new Date(Date.now()+45000).toISOString()}
const req=(value,options={})=>new Request(base+'admin/setup',{headers:{'Cf-Access-Jwt-Assertion':value,...options}})
const good=await token()
const out=await verify(req(good),env)
assert(out&&authBoundary(out,origin,false,env)===undefined&&!out.headers.has('Cf-Access-Jwt-Assertion'))
assert.equal(authBoundary(out,origin,false,{...env,CHIA_SETUP_UNTIL:new Date(Date.now()-500).toISOString()}).status,403)
for(const changes of [{iat:now+1000},{sub:''},{email:''},{type:'org'},{exp:now-1},{aud:['b'.repeat(64)]},{iss:origin}]){
  assert((await verify(req(await token(changes)),env))===null)
}
assert((await verify(new Request(base+'admin/setup'),env))===null)
assert((await verify(req(good,{'X-Chia-Setup':'refuse'}),env))===null)
const postHeaders={'Cf-Access-Jwt-Assertion':good,Origin:origin,'Content-Type':'application/json','X-EmDash-Request':'1','Sec-Fetch-Site':'same-origin'}
const post=(changes)=>new Request(base+'api/setup',{method:'POST',headers:{...postHeaders,...changes}})
assert(await verify(post(),env))
for(const changes of [{Origin:'https://example.invalid'},{'Sec-Fetch-Site':'cross-site'},{'X-EmDash-Request':'0'}]){
  assert((await verify(post(changes),env))===null)
}
console.log('Synthetic JWT, setup timeout and origin checks passed')
const requests=[]
const server=createServer(async (req,res)=>{
  if(req.headers.host!==new URL(local).host||!req.url.startsWith('/_emdash/')){
    res.writeHead(404).end()
    return
  }
  if(req.url==='/_emdash/admin/setup'){
    const page=setupPage()
    res.writeHead(200,Object.fromEntries(page.headers)).end(await page.text())
    return
  }
  const headers=req.headers
  requests.push({method:req.method,site:headers['sec-fetch-site'],originOK:headers.origin===local,x:headers['x-emdash-request']})
  res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({success:true,data:req.method==='GET'?{needsSetup:true}:{seedComplete:true}}))
})
const browser=await chromium.launch({channel:'chrome',headless:true})
await new Promise(done=>server.listen(0,'127.0.0.1',done))
const local='http://127.0.0.1:'+server.address().port
try{
  const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false})
  const p=await context.newPage()
  await p.goto(local+'/_emdash/admin/setup',{timeout:8000})
  await p.locator('button').click()
  await p.getByText('核對完成，建立空站',{exact:true}).click({timeout:3500})
  await p.getByText('建立管理員通行金鑰',{exact:true}).waitFor({timeout:3500})
  assert.deepEqual(requests,[{method:'GET',site:'same-origin',originOK:false,x:'1'},{method:'POST',site:'same-origin',originOK:true,x:'1'}])
  console.log('Local browser-only CSP and two synthetic interactions passed')
}finally{server.close();await browser.close()}
