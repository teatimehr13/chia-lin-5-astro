import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allowsEnglish, requirements } from '../src/locale/rules.mjs'
import { translationStatus, withEditorEnglish } from '../src/locale/status.mjs'

const live = {english_enabled:true,title_zh:'甲',title_en:'A'}
const body = text => [{_type:'block',children:[{_type:'span',text}]}]
test('Editor projects complete translations and keeps empty or incomplete copy private',()=>{
  for(const [type,detail] of [['products','ingredient'],['news','body']]) {
    const zh={title_zh:'甲',[detail+'_zh']:type==='news'?body('中文'):'中文'}
    const incomplete={...zh,title_en:'Title'}
    const empty=withEditorEnglish(type,{...zh,english_enabled:true,original_slug_en:'old'})
    assert.equal(empty.english_enabled,false)
    assert(translationStatus(type,empty)[0].quiet)
    const partial=withEditorEnglish(type,incomplete)
    assert.equal(partial.english_enabled,false)
    const warning=translationStatus(type,partial)[0]
    assert.equal(warning.needed[0].key,detail+'_en')
    assert.equal(warning.state,'翻譯未完成')
    assert(!warning.quiet)
    const done={...partial,...withEditorEnglish(type,{[detail+'_en']:type==='news'?body('English'):'English'},partial)}
    assert.equal(done.english_enabled,true)
    const removed=translationStatus(type,empty,done)[0]
    assert(!removed.quiet)
    assert.match(removed.notice,/將不再顯示/)
    assert.equal(withEditorEnglish(type,{title_en:' '},done).english_enabled,false)
    assert.equal(withEditorEnglish(type,{[detail+'_zh']:''},partial).english_enabled,true)
  }
})
test('Legacy complete translations stay off through unrelated edits and are reviewed before release',()=>{
  for(const type of ['products','news']) {
    const old={...live,english_enabled:0,body_en:body('Test')}
    for(const edit of [{title_zh:'乙'},{body_en:[{...body('Test')[0],_key:'different'}]},
                       {seo_title_en:'New metadata'}, {english_enabled:true,rank:36}]) {
      const row={...old,...withEditorEnglish(type,edit,old)}
      assert.equal(row.english_enabled,0)
      assert.match(translationStatus(type,row,old)[0].review,/原本未公開/)
    }
    const updated={...old,...withEditorEnglish(type,{title_en:'B'},old)}
    assert.equal(withEditorEnglish(type,{rank:36},{...old,english_enabled:1}).english_enabled,1)
    assert.equal(updated.english_enabled,true)
    assert.match(translationStatus(type,updated,old)[0].review,/英文版也會公開/)
    assert.equal(withEditorEnglish(type,{title_en:old.title_en},updated,old).english_enabled,false)
    assert.equal(old.english_enabled,0)
  }
  assert.deepEqual(withEditorEnglish('site_pages',{title_en:'A'}),{title_en:'A'})
})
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
test('Required product fields follow the source. Optional omissions do not block publication',()=>{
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
