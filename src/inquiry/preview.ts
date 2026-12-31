// 預覽 API 只收選品資料。姓名、電話、郵件及留言留在表單所在的分頁。
type Language = 'zh' | 'en'
type Identity = { code: string; productId: string; selectionVersion: string; wpId: number }
type Product = Identity & { title: string; spec: string; photo?: string }
export type ReadCatalogue = (lang: Language,codes:string[]) => Promise<{ lang: Language; items: Product[] }>
type Selection = Identity & { qty: number }

export const limits = { items: 50, qty: 9999 }
const maxBytes = 16 * 1024
export const headers = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
}
const fail = (status: number) => Response.json({ success: false }, { status, headers })
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function validItems(items: unknown): items is Selection[] {
  if (!Array.isArray(items) || items.length > limits.items) return false
  const codes = new Set<string>()
  const ids = new Set<number>()
  const products = new Set<string>()
  for (const item of items) {
    if (!object(item) || Object.keys(item).length !== 5) return false
    const { code, productId, selectionVersion, wpId, qty } = item
    if (typeof code !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(code) ||
        typeof productId !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(productId) ||
        typeof selectionVersion !== 'string' || !/^[a-f0-9]{32}$/.test(selectionVersion) ||
        typeof wpId !== 'number' || !Number.isSafeInteger(wpId) || wpId < 1 ||
        typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1 || qty > limits.qty ||
        codes.has(code.toUpperCase()) || ids.has(wpId) || products.has(productId)) return false
    codes.add(code.toUpperCase())
    ids.add(wpId)
    products.add(productId)
  }
  return true
}

// 即使沒有 Content-Length，也不將整個超大請求載入記憶體。
export async function readInput(request: Request, ceiling = maxBytes): Promise<unknown> {
  const reader = request.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0, input = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > ceiling) {
      await reader.cancel()
      return undefined
    }
    input += decoder.decode(value, { stream: true })
  }
  return JSON.parse(input + decoder.decode())
}

function publishedIndex(items: Product[]) {
  const index = new Map<string, Product | undefined>()
  for (const product of items) {
    const code = product.code.trim().toUpperCase()
    if (code) index.set(code, index.has(code) ? undefined : product)
  }
  return index
}

export async function preview(request: Request, read: ReadCatalogue) {
  const url = new URL(request.url)
  const site = request.headers.get('sec-fetch-site')
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      request.headers.get('origin') !== url.origin || (site && site !== 'same-origin')) return fail(403)
  if (request.method !== 'POST') return fail(405)
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return fail(415)
  if (Number(request.headers.get('content-length')) > maxBytes) return fail(413)
  let body
  try { body = await readInput(request) } catch { return fail(400) }
  if (body === undefined) return fail(413)
  if (!object(body) || url.search || Object.keys(body).length !== ('consent' in body ? 5 : 4)) return fail(400)
  // local 是 UI 與 API 共用的預覽識別字，權限界線是 loopback、同源與公開資料。
  if (body.nonce !== 'local' || ('consent' in body && body.consent !== true) || body.website !== '') return fail(403)
  const { lang, items } = body
  if ((lang !== 'zh' && lang !== 'en') || !validItems(items)) return fail(400)
  const data = await checkSelection(lang,items,read)
  return typeof data === 'number' ? fail(data) : Response.json({ success: true, data }, { headers })
}

export async function checkSelection(lang:Language,items:Selection[],read:ReadCatalogue,withPhotos=false) {
  const data = []
  if (items.length) {
    try {
      const codes=items.map(item=>item.code)
      const local = await read(lang,codes)
      const zh = lang === 'zh' ? local : await read('zh',codes)
      if (local.lang !== lang || zh.lang !== 'zh') return 503
      const products = publishedIndex(local.items)
      const originals = lang === 'zh' ? products : publishedIndex(zh.items)
      for (const { code, productId, selectionVersion, wpId, qty } of items) {
        const p = products.get(code.toUpperCase())
        const original = originals.get(code.toUpperCase())
        // 英文、中文分兩次查詢，兩側都必須符合原選商品及重要欄位，避免查詢間發生換品。
        if (!p || !original || p.wpId !== wpId ||
            [p, original].some(row => row.code !== code || row.productId !== productId ||
              row.selectionVersion !== selectionVersion || !row.title.trim())) return 422
        const spec = p.spec.trim()
        const notification = ['品號 ' + original.code, original.title, original.spec.trim() || spec].filter(Boolean).join(' · ')
        data.push({ code, productId, selectionVersion, wpId, title: p.title, spec, qty, notification,
          ...(withPhotos && original.photo ? {photo:original.photo} : {}) })
      }
    } catch {
      return 503
    }
  }
  // 沿用聯絡頁的一般留言用途，允許不指定品項。
  return data
}
