import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allowsEnglish, requirements } from '../src/locale/rules.mjs'
import { translationStatus } from '../src/locale/status.mjs'

const live = {english_enabled:true,title_zh:'甲',title_en:'A'}
const body = text => [{_type:'block',children:[{_type:'span',text}]}]
test('A shared record can have all five advisory states without making English mandatory for Chinese',()=>{
  const status = edits => translationStatus('products',{...live,...edits},live)[0]
  assert.equal(status({english_enabled:false}).state,'未啟用英文')
  assert.equal(status({title_en:'   '}).state,'尚未翻譯')
  assert.equal(status({ingredient_zh:'甲'}).state,'翻譯未完成')
  assert.equal(status({rank:0}).state,'翻譯已完成')
  assert.equal(status({title_zh:'乙'}).state,'待重新確認')
  assert.ok(status({english_enabled:false}).notice)
  assert.ok(status({title_en:''}).notice)
  assert.equal(status({title_zh:'乙'}).notice,'')
  assert.equal(translationStatus('products',{},null)[0].notice,'')
})
test('Required product fields follow the source. Optional omissions stay visible',()=>{
  for (const key of ['ingredient','dosage','indication','specification']) {
    assert.deepEqual(requirements('products',{...live,[key+'_zh']:'甲'}),['title_en',key+'_en'])
    assert.ok(allowsEnglish('products',{...live,[key+'_zh']:' '}))
  }
  const status = translationStatus('products',{...live,notes_zh:'甲',description_zh:'乙'})[0]
  assert.deepEqual(status.optional.map(o=>o.key),['description_en','notes_en'])
  assert.ok(status.visible)
})
test('Categories and news share a title gate. Only populated Chinese content requires an English body',()=>{
  for(const collection of ['product_categories','news_categories']){
    assert.ok(allowsEnglish(collection,{title_en:'A'}))
    assert.ok(translationStatus(collection,{title_en:''},live)[0].notice)
  }
  const article = {...live,body_zh:body('甲'),body_en:body('A')}
  assert.ok(translationStatus('news',{...article,body_en:body(' ')},article)[0].notice)
  assert.ok(allowsEnglish('news',{...live,body_zh:body('')}))
  assert.equal(translationStatus('news',{...article,body_zh:'甲'},article)[0].review,'')
})
test('Contact and privacy are separate. Home repeaters and the settings address are checked',()=>{
  const pages = {...live,privacy_title_zh:'甲',privacy_title_en:'A',privacy_body_zh:body('甲'),privacy_body_en:body('A')}
  const [contact,privacy] = translationStatus('site_pages',{...pages,privacy_body_en:[]},pages)
  assert.equal(contact.state,'翻譯已完成')
  assert.ok(privacy.notice)
  const home = {heading_zh:'甲',heading_en:'A',services:[{title_zh:'甲'}]}
  assert.ok(translationStatus('homepages',{...home,summary_zh:'乙'},home)[0].notice)
  assert.equal(translationStatus('homepages',home,home)[0].optional[0].key,'services.0.title_en')
  assert.deepEqual(requirements('site_settings',{address:'甲'}),['address_en'])
})
