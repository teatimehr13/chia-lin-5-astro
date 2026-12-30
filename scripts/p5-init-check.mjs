// Real setup and editing against a blank workerd instance. Only synthetic content.
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {resolve} from 'node:path'
import {writeFileSync,copyFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {astro,root} from './runtime.mjs'
import {databaseFile} from './d1-install.mjs'
import {checkInit,startupSQL} from './p5-init.mjs'
import {actor,email,freshProject,origin,port,preview,windowVars} from './p5-auth-lab.mjs'
import seed from '../cms/seed.json' with {type:'json'}

assert.equal(port,4710,'Use npm run test:init')
const project=freshProject()
const notes={at:new Date(),project:project.id,init:checkInit(),events:[],complete:false}
const save=()=>writeFileSync(resolve(root,'evidence/5/init-'+project.id+'.json'),JSON.stringify(notes,null,2))
copyFileSync(resolve(root,'cms/seed.json'),resolve(project.dir,'cms/seed.json'))
let client,server
async function stop() {
  if (!server) return
  await server.close()
  server=null
  await delay(2800)
}
const read=async(path,expected=200)=>{
  const res=await fetch(new URL(path,origin),{redirect:'manual'})
  assert.equal(res.status,expected,path)
  return res
}
try {
  notes.bootstrapBuild=await astro(project,'build')
  const vars=windowVars()
  const headers={'X-Chia-Setup':vars.CHIA_SETUP_SECRET}
  server=await preview(project,vars)
  client=await actor('admin',notes.events)
  const {call,create}=client
  await call('/setup/status','GET',undefined,403)
  const setup=await call('/setup','POST',{title:'Isolated acceptance',includeContent:false},200,headers)
  assert.ok(setup.seedComplete)
  const {options}=await call('/setup/admin','POST',{email:email(),name:'Local tester'},200,headers)
  const credential=await create(options)
  const {user}=await call('/setup/admin/verify','POST',{credential},200,headers)
  assert.equal(user.role,50)
  await client.logout()
  await stop()
  save()
  const db=new DatabaseSync(databaseFile(project))
  try {
    const n=table=>db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n
    assert.equal(n('users'),1)
    assert.equal(db.prepare('SELECT id FROM users').get().id,user.id)
    assert.equal(n('credentials'),1)
    assert.equal(n('_emdash_collections'),7)
    assert.equal(n('_emdash_fields'),82)
    assert.equal(n('_emdash_relations'),0)
    for (const t of ['revisions','media','_emdash_menus','_emdash_menu_items','_emdash_api_tokens','_emdash_oauth_tokens','_emdash_content_references'])assert.equal(n(t),0,t)
    for (const row of seed.collections) {
      assert.equal(n('ec_'+row.slug),0)
      const query=db.prepare('SELECT f.type,f.widget,f.default_value FROM _emdash_fields f JOIN _emdash_collections c ON c.id=f.collection_id WHERE c.slug=? AND f.slug=?')
      for (const field of row.fields){
        const f=query.get(row.slug,field.slug)
        assert.equal(f.type,field.type,field.slug)
        if(field.widget)assert.equal(f.widget,field.widget)
        if(field.type==='json')assert.equal(f.default_value,'[]')
      }
    }
    notes.empty={oneNewAdmin:true,noContentOrImportedIdentities:true,widgets:5}
    db.exec(startupSQL)
    db.exec(startupSQL)
    for (const name of ['chia_reference_write','chia_inquiry_limit','chia_inquiry'])assert.equal(n(name),0)
    const indexes=db.prepare("SELECT name FROM sqlite_schema WHERE type='index' AND (name GLOB 'cl_*' OR name GLOB 'chia_*') ORDER BY name").all().map(x=>x.name)
    assert.equal(indexes.length,4)
    assert.equal(db.prepare('pragma integrity_check').get().integrity_check,'ok')
    assert.deepEqual(db.prepare('pragma foreign_key_check').all(),[])
    notes.schema={indexes,repeated:true}
  } finally {db.close()}
  save()
  // Rebuild without temporary bootstrap bindings. Preserve only this new D1/KV.
  copyFileSync(resolve(root,'cloudflare.config.ts'),resolve(project.dir,'cloudflare.config.ts'))
  notes.standardBuild=await astro(project,'build')
  server=await preview(project)
  await call('/setup/status','GET',undefined,403,headers)
  await call('/auth/dev-bypass','GET',undefined,403)
  await client.login(50)
  const publish=async(collection,slug,data)=>{
    const path='/content/'+collection
    const {item}=await call(path,'POST',{slug,locale:'zh-TW',data},[200,201])
    const resource=path+'/'+item.id
    const {_rev}=await call(resource)
    await call(resource+'/publish','POST',{_rev})
    const live=(await call(resource)).item
    assert.equal(live.status,'published')
    assert.ok(live.liveRevisionId)
    return live
  }
  const category=await publish('product_categories','demo-category',{title_zh:'驗收分類',title_en:'Test category',parent:[]})
  const chosen=await publish('products','demo-product',{title_zh:'測試用品',title_en:'Test item',english_enabled:true,code:'DEMO-01',categories:[category.translationGroup],related:[]})
  assert.deepEqual(chosen.data.categories,[category.translationGroup])
  const list=await (await read('/index.json')).json()
  assert.equal(list.length,1)
  assert.equal(list[0].code,'DEMO-01')
  assert.equal((await (await read('/en/index.json')).json()).length,1)
  await read('/products/')
  await read('/en/products/')
  await read('/sitemap.xml')
  await client.logout()
  notes.public={zh:1,en:1,ordered:true,lockedSetup:true}
  notes.complete=true
} finally {
  await client?.browser.close()
  await stop()
  notes.end=new Date()
  save()
  console.log(project.id,notes.complete,notes.events.at(-1))
}
