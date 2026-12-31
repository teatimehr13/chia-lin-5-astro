import test from 'node:test'
import assert from 'node:assert/strict'
import {product} from '../src/catalog/model.ts'
import {productMeta} from '../src/site/metadata.ts'
import {listingSeo} from '../src/catalog/seo.ts'

const imported = {
  slug:'product-42', code:'42', title_zh:'測試商品', specification_zh:'小盒',
  ingredient_zh:'成分甲', indication_zh:'原文', seo_title_zh:'測試商品',
  seo_description_zh:'主成分：成分甲', title_en:'Sample', specification_en:'Small'
}
function meta(changes={}, others=[], en=false) {
  return productMeta(product({...imported,...changes},en?'en':'zh',[],[]), en, others)
}

test('imported defaults yield to the current language and visible variants',()=>{
  assert.deepEqual(meta(),{title:'測試商品',description:'測試商品 小盒；適應症：原文；主成分：成分甲'})
  assert.equal(meta({},['大盒']).title,'測試商品 小盒')
  assert.equal(meta({},['小盒']).title,'測試商品 品號 42')
  assert.equal(meta({specification_zh:''},['大盒']).title,'測試商品 品號 42')
  assert.deepEqual(meta({},['Small'],true),{title:'Sample Item no. 42',description:'Sample Small Item no. 42'})
})

test('manual overrides are independent and empty values restore automatic output',()=>{
  assert.deepEqual(meta({seo_title_zh:'自訂',description_zh:'說明'},['大盒']),{title:'自訂',description:'說明'})
  assert.deepEqual(meta({seo_description_zh:'指定摘要'},['大盒']),{title:'測試商品 小盒',description:'指定摘要'})
  assert.equal(meta({slug:'new-entry'},['大盒']).title,'測試商品')
  assert.equal(meta({title_zh:'新名稱',seo_title_zh:''}).title,'新名稱')
})

test('the reusable formatter only uses fields provided by its caller',()=>{
  const item = {name:'Desk',variant:'Oak',identifier:'D1',summary:'',details:['90 cm'],titleOverride:'',descriptionOverride:''}
  assert.deepEqual(listingSeo(item,['Pine'],' · '),{title:'Desk Oak',description:'Desk Oak · 90 cm'})
})
