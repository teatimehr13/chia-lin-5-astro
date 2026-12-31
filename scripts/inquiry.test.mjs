import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import products from '../fixtures/full/products.json' with { type: 'json' }
import { preview, limits } from '../src/inquiry/preview.ts'

// 唯讀資料模型，刻意使中英文陣列順序和文章 ID 不同。完全離線。
const origin = 'http://localhost:4651'
const fixture = lang => ({
  lang,
  items: products.map(({ data }, index) => ({
    productId: `id-${index}`, selectionVersion: index.toString(16).padStart(32,'0'),
    wpId: (lang === 'zh' ? 1000 : 2000) + index, code: data.code, title: data['title_' + lang].trim().replace(/\s+/g, ' '),
    spec: data['specification_' + lang], fields: { nhi_code: data.nhi }, url: '/sample/' + data.code,
    brand: lang === 'en' && data.title_en.startsWith('Chia Lin ') ? 'Chia Lin' : undefined,
  })).sort((a, b) => lang === 'zh' ? a.wpId - b.wpId : b.wpId - a.wpId)
})
const catalogs = { zh: fixture('zh'), en: fixture('en') }
const read = async lang => catalogs[lang]
const find = (lang, code) => catalogs[lang].items.find(p => p.code === code)
const select = (lang, code, qty = 1) => {
  const { productId, selectionVersion, wpId } = find(lang, code)
  return { code, productId, selectionVersion, wpId, qty }
}
const record = (code, qty=1) => {
  const p = find('zh',code)
  return [code,qty,p.productId,p.selectionVersion]
}
const link = (...codes) => '?'+new URLSearchParams({
  items: codes.join(','),
  item_ids: codes.map(code=>find('zh',code).productId).join(','),
  item_versions: codes.map(code=>find('zh',code).selectionVersion).join(',')
})
const pair = [select('zh', '81', 7), select('zh', '230')]
const payload = { nonce: 'local', website: '', lang: 'zh', items: pair }
const headers = { origin, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }
const submit = (changes = {}, options = {}, source = read) => preview(new Request(origin + '/api/inquiry/', {
  method: 'POST', headers, body: JSON.stringify({ ...payload, ...changes }), ...options
}), source)

test('中英文核對商品 ID、重要欄位、品號和文章 ID，英文通知對應中文規格', async () => {
  for (const lang of ['zh', 'en']) {
    const items = pair.map(({ code, qty }) => select(lang, code, qty))
    const res = await submit({ lang, items })
    assert.equal(res.status, 200)
    assert.match(res.headers.get('cache-control'), /no-store/)
    const { success, data } = await res.json()
    assert.equal(success, true)
    assert.equal(data.length, 2)
    for (const [index, { code, qty, wpId }] of items.entries()) {
      const zh = find('zh', code)
      const { title, spec } = find(lang, code)
      assert.deepEqual(data[index], { ...select(lang,code,qty), title, spec, notification: '品號 ' + code + ' · ' + zh.title + ' · ' + zh.spec })
    }
  }
})

test('全量型錄的十三組同名產品在 LINE 前六十字和郵件均保有唯一品號', async () => {
  const groups = Object.values(Object.groupBy(catalogs.zh.items, p => p.title)).filter(items => items.length > 1)
  assert.equal(groups.length, 13)
  for (const lang of ['zh', 'en']) {
    const items = groups.flat().map(p => select(lang, p.code))
    const { data } = await (await submit({ lang, items })).json()
    assert.equal(data.length, 26)
    assert.equal(new Set(data.map(p => p.notification.slice(0, 60))).size, 26)
    for (const p of data) assert.ok(p.notification.startsWith('品號 ' + p.code + ' · '))
  }
})

test('預覽免勾選，拒絕舊版明確不同意、陷阱欄位、非同源、非本機及夾帶聯絡資料的請求', async () => {
  assert.equal((await submit({ consent: true })).status, 200)
  for (const changes of [{ consent: false }, { website: 'bot' }, { nonce: 'invalid' }]) {
    assert.equal((await submit(changes)).status, 403)
  }
  for (const change of [{ origin: 'null' }, { origin: origin + '0' }, { 'sec-fetch-site': 'cross-site' }]) {
    assert.equal((await submit({}, { headers: { ...headers, ...change } })).status, 403)
  }
  assert.equal((await submit({}, { headers: { 'content-type': 'application/json' } })).status, 403)
  const remote = 'https://blocked.invalid'
  const req = new Request(remote + '/api/inquiry/', { method: 'POST', headers: { ...headers, origin: remote }, body: JSON.stringify(payload) })
  assert.equal((await preview(req, read)).status, 403)
  for (const field of ['company', 'name', 'phone', 'email', 'message', 'recipient', 'token']) {
    const res = await submit({ [field]: 'must-not-echo' })
    assert.equal(res.status, 400)
    assert.deepEqual(await res.json(), { success: false })
  }
})

test('無效內容、超大內容、重複選品、偽造欄位和數量越界全部拒絕', async () => {
  assert.equal((await submit({}, { body: '{' })).status, 400)
  assert.equal((await submit({}, { body: 'x'.repeat(17000) })).status, 413)
  assert.equal((await submit({}, { headers: { ...headers, 'content-type': 'text/plain' } })).status, 415)
  assert.equal((await submit({ lang: 'fr' })).status, 400)
  const first = pair[0]
  const invalid = [
    undefined, null, {}, [first, first], [first, { ...first, code: '230' }], [first, { ...first, wpId: 3 }],
    [{ code:first.code, wpId:first.wpId, qty:1 }], [{ ...first, productId:'' }], [{ ...first, selectionVersion:42 }],
    [first, { ...pair[1], productId:first.productId }],
    [{ ...first, title: 'forged' }], [{ ...first, spec: 'forged' }], [{ ...first, code: 81 }],
    [{ ...first, wpId: 0 }], [{ ...first, wpId: '1' }], [null],
    ...[0, -1, 1.5, 10000, '3', null].map(qty => [{ ...first, qty }])
  ]
  for (const items of invalid) assert.equal((await submit({ items })).status, 400)
  const maximum = catalogs.zh.items.slice(0, limits.items + 1).map(p => select('zh', p.code, limits.qty))
  assert.equal((await submit({ items: maximum })).status, 400)
  const ok = await submit({ items: maximum.slice(0, limits.items) })
  assert.equal((await ok.json()).data.length, 50)
})

test('不指定品項可留言，品號與 ID 不匹配、下架、重號及資料源中斷均不產生部分預覽', async () => {
  const offline = async () => { throw new Error('Offline') }
  assert.deepEqual(await (await submit({ items: [] }, {}, offline)).json(), { success: true, data: [] })
  assert.equal((await submit({}, {}, offline)).status, 503)
  assert.equal((await submit({ lang: 'en' })).status, 422)
  const missing = lang => ({ lang, items: catalogs[lang].items.filter(p => p.code !== '230') })
  const duplicate = lang => ({ lang, items: [...catalogs[lang].items, find(lang, '230')] })
  for (const source of [missing, duplicate]) {
    const res = await submit({}, {}, source)
    assert.equal(res.status, 422)
    assert.deepEqual(await res.json(), { success: false })
    const en = { lang: 'en', items: [select('en', '230')] }
    assert.equal((await submit(en, {}, lang => lang === 'zh' ? source(lang) : read(lang))).status, 422)
  }
})

const client = readFileSync(new URL('../public/mix/catalog-data.js', import.meta.url), 'utf8')
function open(lang, store, query = '', catalog = catalogs[lang], fetch) {
  const window = { ChiaWP: { lang, catalog, preview: { limits } } }
  window.parent = window
  const dialogs = []
  const location = { origin, href: origin + '/products/' + query }
  vm.runInNewContext(client, {
    window, location, URL, fetch,
    history: { replaceState(_, __, url) { location.href = url.href } },
    popup: title => dialogs.push(title),
    sessionStorage: {
      getItem: k => store.get(k), setItem: (k,v) => store.set(k, v), removeItem: k => store.delete(k),
    }
  })
  return { catalog: window.ChiaCatalog, list: window.ChiaCatalog.createList(true), dialogs, location }
}

test('重複加入不變動清單，復原保留原順序、數量與跨語身分',()=>{
  const store=new Map()
  const {list}=open('zh',store)
  for(const id of [0,1,2])assert.ok(list.add(id))
  list.quantities.set(1,17)
  assert.equal(list.add(1),false)
  assert.deepEqual([...list.ids],[0,1,2])
  let dismissed=0
  const undo=list.remove(1,()=>dismissed++)
  assert.deepEqual([...open('zh',store).list.ids],[0,2])
  assert.ok(undo())
  assert.equal(undo(),false)
  assert.equal(dismissed,1)
  assert.deepEqual([...list.ids],[0,1,2])
  const translated=open('en',store).list
  assert.equal(translated.quantities.get([...translated.ids][1]),17)
  const old=list.remove(0,()=>{})
  const recent=list.remove(1,()=>{})
  assert.equal(old(),false)
  list.clear()
  assert.equal(recent(),false)
  assert.equal(list.ids.size,0)
})

test('同名重配及跨語查詢期間身分或資料變動時，不可預覽部分清單', async () => {
  const items = pair.map(({ code,qty })=>select('en',code,qty))
  for (const field of [{productId:'reassigned'}, {selectionVersion:'f'.repeat(32)}]) {
    const wrong = [{...items[0],...field},items[1]]
    assert.equal((await submit({lang:'en',items:wrong})).status,422)
    const changed = lang=>lang==='en'?read(lang):{lang,items:catalogs.zh.items.map(p=>p.code==='81'?{...p,...field}:p)}
    const response = await submit({lang:'en',items},{},changed)
    assert.equal(response.status,422)
    assert.deepEqual(await response.json(),{success:false})
  }
})

test('舊網址、殘缺與重號網址、舊清單及儲存損毀都要求主動移除或重選', () => {
  const key = 'chia-lin.preview.inquiry.v1'
  const legacy = new Map([[key,JSON.stringify([['81',7]])]])
  for(const [store,query] of [
    [legacy,''],[new Map([[key,'broken']]),''],[new Map(),'?items='],
    [new Map(),'?items=81&item_qty=7'],[new Map(),link('81')+'&items=230'],
    [new Map(),link('81','81')],[new Map(),link('81','230')+'&item_qty=3'],
    [new Map(),link('81')+'&item_qty=0'],[new Map(),'?item_ids=missing']
  ]) {
    const {list,catalog}=open('zh',store,query)
    assert.equal(list.ids.size,0)
    assert.ok(list.unavailable.size)
    list.save()
    assert.equal(store.has(key),false)
    assert.ok(open('en',store).list.unavailable.size)
    list.clear()
    assert.equal(store.size,0)
    assert.ok(list.add(catalog.byCode.get('81').id))
    assert.equal(list.unavailable.size,0)
  }
})

test('原選網址遇到缺品、改碼、同名同 wpId 重配、重號或重要資料改變，絕不沿用數量', () => {
  const original=find('zh','81')
  const other={...original, productId:'replacement'}
  for (const items of [[],[{...original,code:'changed'}],[other],[original,other],[{...original,selectionVersion:'e'.repeat(32)}]]) {
    const store=new Map()
    const changed={lang:'zh',items}
    const {list,catalog}=open('zh',store,link('81')+'&item_qty=7',changed)
    assert.equal(list.ids.size,0)
    assert.equal(list.unavailable.size,1)
    assert.equal(open('zh',store,'',changed).list.ids.size,0)
    if (items.length===1) {
      assert.ok(list.add(0))
      list.save()
      assert.equal(list.unavailable.size,0)
      assert.equal(open('zh',store,'',changed).list.quantities.get(0),1)
    } else assert.equal(catalog.byCode.has('81'),false)
  }
})

test('共享清單保存原選身分與數量，跨語言重排、移除、清空及一次性網址選品', () => {
  const store = new Map()
  const zh = open('zh', store, link('81','230','233')+'&q=abc#query')
  assert.equal(zh.location.href, origin + '/products/?q=abc#query')
  assert.equal(zh.list.ids.size, 3)
  zh.list.quantities.set(zh.catalog.byCode.get('81').id, 7)
  zh.list.ids.delete(zh.catalog.byCode.get('233').id)
  zh.list.save()
  assert.deepEqual(JSON.parse([...store.values()][0]), [record('81',7),record('230')])
  const en = open('en', store)
  assert.deepEqual([...en.list.ids].map(id => en.catalog.items[id].code), ['81', '230'])
  assert.equal(en.list.quantities.get(en.catalog.byCode.get('81').id), 7)
  en.list.clear()
  assert.equal(store.size, 0)
  zh.list.restore()
  assert.equal(zh.list.ids.size, 0)
})

test('首頁延後查詢遇到同品號同文章 ID 的換品或改規格，保留失效原選直到重選', async () => {
  const original = find('zh','81')
  for (const field of [{productId:'replacement'}, {selectionVersion:'f'.repeat(32)}]) {
    const store = new Map()
    const {list,catalog} = open('zh',store,link('81')+'&item_qty=7',
      {lang:'zh',partial:true,items:[original]},async()=>Response.json([{...original,...field}]))
    assert.equal(list.ids.size,1)
    await catalog.loadSearch()
    list.reconcile()
    assert.equal(list.ids.size,0)
    assert.equal(list.unavailable.size,1)
    assert.deepEqual(JSON.parse([...store.values()][0]),[record('81',7)])
    assert.ok(list.add(catalog.byCode.get('81').id))
    list.save()
    assert.equal(JSON.parse([...store.values()][0])[0][1],1)
  }
})

test('切到尚未發佈翻譯的語言後再返回，已選品號和數量不丟失', () => {
  const store = new Map()
  const zh = open('zh', store, link('81','230'))
  zh.list.quantities.set(zh.catalog.byCode.get('81').id, 5)
  zh.list.save()
  const filtered = { lang: 'en', items: catalogs.en.items.filter(p => p.code !== '81') }
  const en = open('en', store, '', filtered)
  assert.equal(en.list.ids.size, 1)
  assert.deepEqual([...en.list.unavailable.get('81')],record('81',5))
  en.list.save()
  zh.list.restore()
  assert.equal(zh.list.ids.size, 2)
  assert.equal(zh.list.quantities.get(zh.catalog.byCode.get('81').id), 5)
})

test('停用儲存仍可攜帶數量至其他本機頁，重整不重複套用，外站連結不加參數', () => {
  const blocked = { get() { throw Error() }, set() { throw Error() }, delete() { throw Error() } }
  const zh = open('zh', blocked, link('81','230'))
  zh.list.quantities.set(zh.catalog.byCode.get('81').id, 7)
  const target = new URL(origin + '/en/contact-us/')
  zh.list.transfer(target,!zh.list.save())
  assert.equal(target.search,'')
  assert.ok(target.hash.startsWith('#clq='))
  const en = open('en',new Map(),target.hash)
  assert.equal(en.list.quantities.get(en.catalog.byCode.get('81').id),7)
  assert.equal(en.list.quantities.get(en.catalog.byCode.get('230').id),1)
  assert.equal(en.location.href,origin+'/products/')
  const other = new URL('https://blocked.invalid/')
  zh.list.transfer(other,true)
  assert.equal(other.search,'')
  assert.equal(other.hash,'')
})

test('健保碼支援全形、片段和大小寫，英文保留原廠牌與清單上限提示', () => {
  for (const lang of ['zh', 'en']) {
    const { catalog, list, dialogs } = open(lang, new Map())
    assert.ok(catalog.search('ＡＣ５５５６３１００').length)
    assert.deepEqual(catalog.search('ａｃ５５５６３１００'), catalog.search('AC55563100'))
    assert.ok(catalog.search('555631').some(p => p.fields.nhi_code === 'AC55563100'))
    assert.equal(catalog.byCode.get('81').brand, lang === 'zh' ? '嘉林' : 'Chia Lin')
    for (let i = 0; i < 50; i++) assert.ok(list.add(i))
    assert.equal(list.add(50), false)
    assert.equal(dialogs[0], lang === 'zh' ? '詢價清單已滿' : 'Inquiry list full')
  }
})
