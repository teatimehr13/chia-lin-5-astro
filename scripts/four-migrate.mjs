// Additive. No PUT/restore/publish on existing content, including user drafts.
import {session} from './local.mjs'
import {startFour} from './four-lab.mjs'
import {lab,root,astro} from './runtime.mjs'
import {cloneState} from './load-lab.mjs'
import {importSite} from './site-cms.mjs'
import {existsSync,cpSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'

const topics = 'news_categories'
const schema = '/schema/collections'
export async function migrateFour(api){
  const created=[]
  const siteFields=schema+'/site_settings/fields'
  const oldAddress=(await api(siteFields)).items.find(field=>field.slug==='address_en')
  if(oldAddress?.label==='英文地址（留空沿用地址）'){
    await api(siteFields+'/address_en','PUT',{label:'英文地址（留空不顯示）'})
    created.push('site_settings.address_en:label')
  }
  const initial=!(await api(schema)).items.some(item=>item.slug===topics)
  if(initial) {
    await api(schema,'POST',{slug:topics,label:'消息分類',labelSingular:'消息分類',routable:false,supports:['drafts','revisions']})
    created.push(topics)
  }
  for(const [col,fields] of [
    [topics,[['title_zh','中文分類名稱','string',true],['title_en','英文分類名稱','string'],['rank','排序（小至大，空白置後）','integer']]],
    ['news',[['topic_key','消息分類','string'],['cover_image','消息圖片','image']]]
  ]){
    const path=schema+'/'+col+'/fields'
    const current=(await api(path)).items
    for(const [slug,label,type,required=false] of fields){
      const old=current.find(f=>f.slug===slug)
      if(old){assert.equal(old.type,type);continue}
      await api(path,'POST',{slug,label,type,required})
      created.push(col+'.'+slug)
    }
  }
  if(initial||!(await api('/content/'+topics+'?limit=1')).items.length&&created.length){
    await api(schema+'/'+topics,'PUT',{titleField:'title_zh'})
    const labels=new Map()
    for(const entry of (await api('/content/news?limit=100')).items){
      for(const {key,label_zh} of entry.data.topics||[])if(key&&label_zh)labels.set(key,label_zh)
    }
    let rank=10
    for(const [slug,title_zh] of labels){
      const path='/content/'+topics
      const data={title_zh,rank,...(title_zh==='產品資訊'?{title_en:'Product News'}:{})}
      const {item}=await api(path,'POST',{slug,locale:'zh-TW',data})
      const ref=path+'/'+item.id
      const {_rev}=await api(ref)
      await api(ref+'/publish','POST',{_rev})
      created.push('topic/'+slug)
      rank+=10
    }
  }
  return created
}
async function run(kind){
  assert.ok(['interactive','prepared','baseline'].includes(kind))
  const to=resolve(root,'.local',kind,'v3')
  let project,api,server
  if(kind==='interactive')api=await session()
  else{
    assert.ok(!existsSync(to),'Frozen snapshot exists')
    if(kind==='prepared')({project,api,server}=await startFour('prepare',4631,{version:'phase34'}))
    else{
      project=lab('full')
      cloneState(project)
      server=await astro(project,'dev',4632)
    }
  }
  try{
    if(!api)api=await session({origin:'http://localhost:4632'})
    if(kind==='baseline')console.log(await importSite(api))
    const created=await migrateFour(api)
    const again=await migrateFour(api)
    assert.deepEqual(again,[])
    const news=(await api('/content/news?limit=100')).items
    const summary={kind,created,again,news:news.length,drafts:news.filter(n=>n.draftRevisionId).map(n=>n.slug),topics:(await api('/content/news_categories')).items.map(n=>[n.slug,n.status]),time:new Date()}
    console.log(summary)
    writeFileSync('evidence/4b/migrate-'+kind+'.json',JSON.stringify(summary,null,2))
  }finally{
    await api?.('/auth/logout','POST',{}).catch(()=>{})
    await server?.close()
  }
  if(project)cpSync(resolve(project.dir,'.local/db',project.id,'v3'),to,{recursive:true,force:false,errorOnExist:true})
}
if(import.meta.main)await run(process.argv[2])
