import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {transformWithOxc} from 'vite'
import {pairItems,menuHref,changes} from '../src/navigation/menu-pair.mjs'
import {adaptMenus} from '../src/navigation/admin-build.mjs'
import {navigationTools} from '../src/navigation/admin-tools.mjs'

const row=(id,parentId,sortOrder,customUrl)=>({id,translationGroup:id,parentId,sortOrder,
  label:id,type:'custom',customUrl,target:null,cssClasses:null})
const zh=[row('a',null,0,'#products'),row('b',null,1,'/聯絡/'),row('c','a',0,'/news/')]
const en=[row('x',null,0,'#products'),row('y',null,1,'/en/contact-us/'),row('z','x',0,'/news/')]
const pairs=pairItems(zh,en)
const mutate=(op,input,id)=>changes({zh,pairs,op,input,id,makeId:()=>crypto.randomUUID()})

test('existing menus compare hierarchy and destination before editing',()=>{
  assert.equal(pairs.get('c').id,'z')
  assert.equal(pairItems(zh,en.slice(1)),undefined)
  assert.equal(pairItems(zh,[en[0],en[1],{...en[2],parentId:'y'}]),undefined)
  assert.equal(pairItems(zh,[{...en[0],sortOrder:1},{...en[1],sortOrder:0},en[2]]),undefined)
  const labels={label:'聯絡',labelEn:'Contact'}
  const update=mutate('update',labels,'b')
  assert.deepEqual(update.map(r=>[r.id,r.label,r.customUrl]),[['b','聯絡','/聯絡/'],['y','Contact','/en/contact-us/']])
  assert.equal(mutate('update',{...labels,type:'custom',customUrl:'/'},'b'),undefined)
  assert.equal(en[1].label,'y')
})

test('paired create, delete and reorder maintain both trees and reject cycles',()=>{
  const input={type:'custom',label:'據點',labelEn:'Locations',customUrl:'/#area',parentId:'a'}
  const [a,b]=mutate('create',input)
  assert.equal(a.sortOrder,1)
  assert.equal(b.sortOrder,1)
  assert.equal(b.parentId,'x')
  assert.equal(a.translationGroup,b.translationGroup)
  assert.notEqual(a.id,b.id)
  assert.equal(mutate('create',{...input,parentId:'x'}),undefined)
  assert.equal(mutate('create',{...input,type:'collection',referenceCollection:'site_settings',referenceId:'global'}),undefined)
  assert.deepEqual(mutate('remove',{},'a').map(i=>i.id),['a','x','c','z'])
  const move=(id,parentId,sortOrder=0)=>({id,parentId,sortOrder})
  const items=[move('a','b'),move('b',null),move('c','a')]
  assert.deepEqual(mutate('reorder',{items}).map(i=>i.parentId),['b','y',null,null,'a','x'])
  assert.equal(mutate('reorder',{items:items.slice(1)}),undefined)
  assert.equal(mutate('reorder',{items:[move('a','c'),...items.slice(1)]}),undefined)
  assert.equal(mutate('reorder',{items:[move('a',null),...items.slice(1)]}),undefined)
})

test('site picker and legacy public location link stay distinct',()=>{
  const tools=navigationTools()
  assert.deepEqual(tools.sources.map(s=>s.label),['網站頁面','首頁區塊','藥品分類','商品','消息分類','最新消息','自訂連結'])
  assert.equal(tools.rows('pages','',[]).length,5)
  const area=tools.rows('sections','據點',[{customUrl:'#area'}])[0]
  assert.equal(area.input.customUrl,'/#area')
  assert.equal(area.inMenu,false)
  for(const href of ['#products','/privacy-policy/','https://example.org/','tel:123','mailto:a@example.org'])assert.ok(menuHref(href))
  for(const href of ['javascript:void(0)','//example.org','/\\example.org','/bad\n','data:text/html,foo'])assert.ok(!menuHref(href))
})

test('menu adapter parses with both EmDash JSX call forms',async()=>{
  const dist=new URL('../node_modules/@emdash-cms/admin/dist/',import.meta.url)
  const file=readdirSync(dist).find(f=>/^App-.+\.js$/.test(f))
  const code=readFileSync(new URL(file,dist),'utf8')
  for(const input of [code,code.replace(/\bjsx\(/g,'(0, import_jsx_runtime.jsx)(')]){
    const output=adaptMenus(input)
    assert.ok(output.includes('chiaMenus.send(')&&output.includes('labelEn'))
    await transformWithOxc(output,'admin.js')
  }
})
