// Current Access credential in CLI only. No EmDash session or cookie jar.
import {endUser,out} from './p6a-client.mjs'
import {join,resolve} from 'node:path'
import {readFileSync,realpathSync,writeFileSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {variant,mediaKey} from '../src/images/pictures.ts'
const trial='chia-lin-trial-p6a'
const result={at:new Date(),complete:false,rows:[]}
try{
 const file=resolve(import.meta.dirname,'../.local/p6a-control',trial+'-withdrawn-media.json')
 assert(realpathSync.native(file)===file)
 const stored=JSON.parse(readFileSync(file))
 const source='/_emdash/api/media/file/'+stored.key
 assert(stored.site===trial&&mediaKey.test(source))
 const small=variant(source,320,85)
 const {request}=await endUser()
 for(const [label,path,status,method='GET'] of [
   ['front','/',200],['session','/_emdash/api/auth/me',401],
   ['setup','/_emdash/api/setup/status',403],['test page removed','/_emdash/qa-6a',[403,404]],
   ['withdrawn zh','/api/catalogue.json?lang=zh&code=SAMPLE-EDIT',200],
   ['withdrawn en','/api/catalogue.json?lang=en&code=SAMPLE-EDIT',200],
   ['original',source,404],['thumbnail',small,404],
   ['original-range',source,404,'range'],['thumbnail-range',small,404,'range'],
   ['original-head',source,404,'HEAD'],['thumbnail-head',small,404,'HEAD']]){
   await wait(1090)
   const at=new Date()
   const r=await request(path,method==='range'?{headers:{range:'bytes=0-5'}}:{method})
   const bytes=Buffer.from(await r.arrayBuffer())
   const text=bytes.toString('utf8')
   const row={at,label,status:r.status,bytes:bytes.length,private:!!r.headers.get('cache-control')?.includes('no-store'),
      noindex:!!r.headers.get('x-robots-tag')?.includes('noindex')}
   result.rows.push(row)
   if(label==='test page removed'){
     row.testUI=/開始驗收並下載匿名結果|私有站後台驗收/.test(text)
     assert(!row.testUI&&[200,403,404].includes(r.status))
   }else assert.equal(r.status,status)
   if(label==='front')assert(text.includes('合成型錄')&&row.noindex&&row.private)
   if(label.startsWith('withdrawn'))assert.deepEqual(JSON.parse(text),[])
   if(label.startsWith('original')||label.startsWith('thumbnail'))assert(bytes.length===0&&row.private&&row.noindex)
 }
 result.complete=true
}catch(e){result.stop=e.stack?.match(/p6a-verify-private\.mjs:\d+/)?.[0]??'client';process.exitCode=1}
result.end=new Date()
const file='private-final-'+Date.now()+'.json'
writeFileSync(join(out,file),JSON.stringify(result,null,2)+'\n',{flag:'wx'})
console.log(file,result.complete,result.stop,result.rows.map(r=>[r.label,r.status,r.bytes,r.testUI]))
