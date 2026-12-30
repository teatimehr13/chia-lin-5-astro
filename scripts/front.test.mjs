// Anonymous, read-only GETs against the isolated 2A site. No editor session or token.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import samples from '../fixtures/products.json' with { type: 'json' }
import sources from '../fixtures/sources.json' with { type: 'json' }
import { category, matches, product, visible } from '../src/catalog/model.ts'
const origin = 'http://localhost:4622'

const order = samples.toSorted((a, b) => a.rank - b.rank).map(row => row.code)
const assignments = { 81: ['digestive', 'antacids'], 230: ['otc'], 70: ['nervous', 'antidepressants'] }
const captures = (html, pattern) => [...html.matchAll(pattern)].map(match => match[1])
const codes = html => captures(html, /<li data-code="([^"]+)"/g).filter(code => order.includes(code))
const includes = (html, expected) => assert.ok(html.includes(expected), 'Missing ' + expected)

async function get(path, status = 200) {
  assert.equal(origin, 'http://localhost:4622')
  assert.match(path, /^\/(?!\/)/)
  const response = await fetch(origin + path, { redirect: 'manual', signal: AbortSignal.timeout(20000) })
  assert.equal(response.status, status, path)
  if (!['/', '/en/'].includes(path)) assert.match(response.headers.get('cache-control') ?? '', /no-store/, path)
  return response
}

async function page(path, status = 200) {
  const html = await (await get(path, status)).text()
  assert.match(html, /<meta name="robots" content="[^"]*noindex/)
  assert.equal(html.match(/<h1[> ]/g)?.length, 1, path)
  assert.doesNotMatch(html, /dev-bypass|draftRevisionId|translationGroup|english_enabled/)
  if (status === 200) {
    const pathname = path.split('?')[0]
    const en = pathname.startsWith('/en/')
    const rootPath = en ? pathname.slice(3) : pathname
    includes(html, '<html lang="' + (en ? 'en' : 'zh-TW') + '"')
    includes(html, 'rel="canonical" href="' + origin + pathname + '"')
    for (const locale of ['zh-TW', 'en', 'x-default']) {
      includes(html, 'hreflang="' + locale + '" href="' + origin + (locale === 'en' ? '/en' : '') + rootPath + '"')
    }
    includes(html, 'class="language" href="' + (en ? '' : '/en') + rootPath + '"')
  } else {
    assert.doesNotMatch(html, /rel="canonical"|hreflang=|data-code=/)
  }
  return html
}

test('模型只接受已發布和明確啟用的英文版本，分類與顯示欄位不跨語回退', () => {
  const row = { slug: 'p', title_zh: '中文品名', title_en: 'English only', status: 'published', notes_zh: '中文備註' }
  assert.ok(visible(row, 'zh'))
  for (const english_enabled of [false, undefined, 0, 1, 'false', 'true']) {
    assert.ok(!visible({ ...row, english_enabled }, 'en'))
  }
  row.english_enabled = true
  assert.ok(visible(row, 'en'))
  assert.ok(!visible({ ...row, title_en: '   ' }, 'en'))
  assert.ok(!visible({ ...row, status: 'draft' }, 'zh'))
  assert.ok(!visible({ ...row, status: 'draft' }, 'en'))
  assert.ok(!matches(row, 'zh', 'English'))
  assert.ok(!matches(row, 'en', '中文'))
  assert.equal(category({ ...row, title_en: '' }, 'en'), undefined)
  assert.equal(category({ ...row, status: 'draft' }, 'zh'), undefined)
  assert.equal(product(row, 'en', [], []).notes, '')
  assert.equal(product(row, 'en', [], []).seoTitle, 'English only')
})

for (const [lang, prefix, other] of [['zh', '', 'en'], ['en', '/en', 'zh']]) {
  test(lang + ' 固定入口不含商品快照，列表依排序顯示同名商品和不同規格', async () => {
    const home = await page(prefix + '/')
    includes(home, 'href="' + prefix + '/products/"')
    includes(home, 'action="' + prefix + '/search/"')
    assert.doesNotMatch(home, /data-code=|product-\d+|_emdash\/api\/media/)
    const html = await page(prefix + '/products/')
    assert.deepEqual(codes(html), order)
    for (const sample of samples) {
      includes(html, 'href="' + prefix + '/products/product-' + sample.code + '/"')
      includes(html, sample[lang].specification)
      assert.ok(!html.includes(sample[other].title))
    }
  })

  test(lang + ' 詳頁核對各語原文、SEO、相簿檔案及相關商品分類', async () => {
    for (const sample of samples) {
      const local = sample[lang]
      const html = await page(prefix + '/products/product-' + sample.code + '/')
      includes(html, '<h1>' + local.title + '</h1>')
      includes(html, '<title>' + local.seoTitle + '</title>')
      includes(html, 'name="description" content="' + local.seoDescription + '"')
      includes(html, 'alt="' + local.alt + '"')
      assert.ok(!html.includes(sample[other].title))
      for (const field of ['specification', 'ingredient', 'indication', 'dosage', 'notes']) {
        if (local[field]) includes(html, local[field])
        else assert.ok(!html.includes('data-field="' + field + '"'))
      }
      includes(html, 'data-field="packs"')
      for (const slug of assignments[sample.code]) includes(html, 'href="' + prefix + '/categories/' + slug + '/"')
      if (sample.code !== '81') {
        const related = html.split('class="related"')[1] ?? ''
        includes(related, 'href="' + prefix + '/products/product-81/"')
        includes(related, 'href="' + prefix + '/categories/antacids/"')
      }
      const photos = captures(html, /<img src="([^"]+)"/g)
      const expected = sources.products.find(item => item.code === sample.code).images
      assert.equal(photos.length, expected.length)
      for (const [i, src] of photos.entries()) {
        assert.match(src, /^\/_emdash\/api\/media\/file\/[\w.-]+$/)
        const image = await fetch(origin + src, { redirect: 'manual', signal: AbortSignal.timeout(15000) })
        assert.equal(image.status, 200)
        const hash = createHash('sha256').update(new Uint8Array(await image.arrayBuffer())).digest('hex')
        assert.equal(hash, expected[i].sha256)
      }
    }
  })

  test(lang + ' 分類頁按已發布關聯篩選，子分類可回上層', async () => {
    for (const [code, slugs] of Object.entries(assignments)) {
      for (const [i, slug] of slugs.entries()) {
        const html = await page(prefix + '/categories/' + slug + '/')
        assert.deepEqual(codes(html), [code])
        if (i) includes(html.split('<ul class="listing"')[0], 'href="' + prefix + '/categories/' + slugs[0] + '/"')
      }
    }
  })

  test(lang + ' 部分品名只查本語系，品號與健保碼可跨語查找', async () => {
    for (const [q, expected] of [
      ['嘉胃樂', lang === 'zh' ? ['230', '81'] : []],
      ['famOTi', lang === 'en' ? ['230', '81'] : []],
      ['70', ['70']], ['ＡＣ４２５７０１００', ['70']], ['a038776100', ['230', '81']],
    ]) {
      const html = await page(prefix + '/search/?q=' + encodeURIComponent(q))
      assert.deepEqual(codes(html), expected, q)
    }
  })

  test(lang + ' JSON 索引只含允許的公開欄位並指向當前語系', async () => {
    const response = await get(prefix + '/index.json')
    assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/)
    const rows = await response.json()
    assert.deepEqual(rows.filter(row => order.includes(row.code)).map(row => row.code), order)
    for (const row of rows) {
      assert.deepEqual(Object.keys(row).sort(), ['categories', 'code', 'nhi', 'slug', 'title', 'url'])
      assert.equal(row.url, prefix + '/products/' + encodeURIComponent(row.slug) + '/')
      for (const link of row.categories) assert.deepEqual(Object.keys(link).sort(), ['slug', 'title'])
      const sample = samples.find(item => item.code === row.code)
      if (!sample) continue
      assert.equal(row.slug, 'product-' + row.code)
      assert.equal(row.title, sample[lang].title)
      assert.equal(row.nhi, sample.nhi)
      assert.deepEqual(row.categories.map(link => link.slug), assignments[row.code])
    }
  })

  test(lang + ' 錯誤 slug 與無效預覽不建立公開頁', async () => {
    await page(prefix + '/products/sample-70/', 404)
    await page(prefix + '/products/unpublished-dummy/?_preview=invalid', 404)
    await page(prefix + '/categories/nonexistent-group/', 404)
    const html = await page(prefix + '/products/product-70/?_preview=invalid')
    includes(html, '<h1>' + samples.find(item => item.code === '70')[lang].title + '</h1>')
  })
}

test('sitemap 包含兩語入口、列表、商品、分類，不含搜尋、API 或預覽參數', async () => {
  const response = await get('/sitemap.xml')
  assert.match(response.headers.get('content-type') ?? '', /xml/)
  const paths = captures(await response.text(), /<loc>([^<]+)<\/loc>/g)
  assert.equal(new Set(paths).size, paths.length)
  for (const prefix of ['', '/en']) {
    for (const path of ['/', '/products/', ...order.map(code => '/products/product-' + code + '/'),
      ...Object.values(assignments).flat().map(slug => '/categories/' + slug + '/')]) {
      includes(paths, origin + prefix + path)
    }
  }
  for (const path of paths) {
    assert.ok(path.startsWith(origin + '/') && path.endsWith('/'))
    assert.doesNotMatch(path, /\?|\/search\/|_emdash|\.json|sample-\d+/)
  }
})
