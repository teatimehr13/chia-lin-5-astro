// Isolated minimal widget + sidebar probe, independent of the catalogue migration.
import {startFour} from './four-lab.mjs'
import {adminPage, localBrowser} from './browser.mjs'
import {writeFileSync} from 'node:fs'
import {databaseFile} from './d1-install.mjs'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
const out={started:new Date(),errors:[]}
const {api,origin,project,server}=await startFour('ui',4652,{before(project){
  const db=new DatabaseSync(databaseFile(project))
  try {
    db.exec(`BEGIN EXCLUSIVE;
      ALTER TABLE ec_news ADD COLUMN clprobe TEXT;
      INSERT INTO _emdash_fields (id,collection_id,slug,label,type,column_type,widget,sort_order)
        SELECT '01MB116PH2GJE6D1KR6G9P6ZIP',id,'clprobe','Probe','json','TEXT','chia-lin-product-editor:probe',50
        FROM _emdash_collections WHERE slug='news';
      COMMIT;`)
  } finally { db.close() }
  writeFileSync(project.dir+'/src/admin2a/editor.mjs',`
import {createElement as h,useState} from 'react'
import {guardConflicts} from './conflicts.mjs'
let dispose
new MutationObserver(()=>{
  const form=document.querySelector('[data-emdash-editor-canvas]')?.closest('form')
  const id=location.pathname.split('/').pop()
  if(form&&!dispose&&id.length===26)dispose=guardConflicts(form,id,'news')
}).observe(document.body,{childList:true,subtree:true})
export const fields={probe({id,value,onChange}){
  return h('button',{type:'button',id,onClick:()=>onChange(['second','first'])},JSON.stringify(value)||'empty')
}}
function Panel({editorDraft,entry}){
  const [result,show]=useState({})
  return h('button',{type:'button','data-ui-probe':'',onClick:()=>{
    const {fields,readOnly}=editorDraft.get()
    show({keys:Object.keys(fields),readOnly,legacy:fields.topics?.[0]?.key,probe:fields.clprobe,title:fields.title_en})
  }},JSON.stringify(result))
}
export const contentEditorPanels=[{id:'probe',title:'校對',collections:['news'],component:Panel}]
`)
}})
let browser,page
try {
  out.lab=project.id
  await api('/auth/me','POST',{action:'dismissWelcome'})
  out.schema=(await api('/schema/collections/news/fields')).items.find(row=>row.slug==='clprobe')?.type
  const product=(await api('/content/products?status=published&limit=1')).items[0]
  out.listKeys=Object.keys(product)
  const item=(await api('/content/news/article-2516')).item
  const url='/content/news/'+item.id
  ;({browser,page}=await localBrowser(origin))
  out.chrome=browser.version()
  page.on('pageerror',e=>out.errors.push(e.message.slice(0,200)))
  await adminPage(page)
  const open=async path=>{
    await page.goto('/_emdash/admin'+path+'?locale=zh-TW')
    await page.locator('#field-clprobe').waitFor({timeout:30000})
    await page.waitForTimeout(450)
    return page.locator('[data-ui-probe]')
  }
  const panel=await open(url)
  await page.locator('#field-title_en').fill('UI PROBE')
  await page.locator('#field-clprobe').click()
  await panel.click({timeout:4000})
  out.panel=JSON.parse(await panel.textContent())
  const request=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/_emdash/api'+url)
  await page.keyboard.press('Control+s')
  const r=await request
  out.saved=r.status()
  out.versioned=!!r.request().postDataJSON()._rev
  const after=(await api(url)).item
  out.draft=after.data.clprobe
  out.liveUnchanged=after.liveRevisionId===item.liveRevisionId
  out.newPanel=(await open('/content/news/new')).count()
  out.newPanel=await out.newPanel
  assert.deepEqual(out.draft,['second','first'])
  assert.equal(out.liveUnchanged,true)
  assert.equal(out.panel.title,'UI PROBE')
  out.passed=true
} finally {
  await browser?.close()
  await api('/auth/logout','POST',{}).catch(()=>{})
  await server.close()
  out.finished=new Date()
  console.log(out)
  writeFileSync('evidence/4d/ui-probe-'+project.id+'.json',JSON.stringify(out,null,2))
}
