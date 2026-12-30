import { compareRank, numericRank, orderSnapshot, type Collection, type Entry, type OrderData } from './rank'

type Item = {
  id: string, slug: string, version: number, updatedAt: string, status: string,
  liveRevisionId: string | null, draftRevisionId: string | null, scheduledAt?: string | null,
  data: Record<string, unknown>, translationGroup: string, locale: string
}
type Result = { item: Item, _rev: string }

async function request<T = { data: Result }>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method, redirect: 'error', cache: 'no-store', credentials: 'same-origin',
    headers: { 'X-EmDash-Request': '1', 'Content-Type': 'application/json',
      ...(method !== 'GET' && path.startsWith('/_emdash/') ? { 'X-ChiaLin-Editor': 'reviewed' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const result = await response.json() as T & { success?: boolean }
  if (!response.ok || result.success === false) {
    const hint = response.status === 409 ? '版本或編輯鎖衝突' :
      [401, 403].includes(response.status) ? '管理員登入已失效' : '請檢查集合設定及連線'
    throw Error(hint + '（HTTP ' + response.status + '）')
  }
  return result
}

const endpoint = (name: Collection) => '/api/catalog-order?collection=' + name
export const loadOrder = (name: Collection) => request<OrderData>(endpoint(name))

function contentUnchanged(a: Item, b: Item) {
  return a.id === b.id && a.slug === b.slug && b.status === 'published' && !b.scheduledAt &&
    a.locale === b.locale && a.translationGroup === b.translationGroup &&
    [...new Set([...Object.keys(a.data), ...Object.keys(b.data)])]
      .every(key => key === 'rank' || JSON.stringify(a.data[key]) === JSON.stringify(b.data[key]))
}

export async function publishRank(name: Collection, current: OrderData, original: Entry, next: Entry) {
  const path = '/_emdash/api/content/' + name + '/' + encodeURIComponent(original.id)
  const conflict = () => Error('內容或版本有異動，已停止發布')
  if (original.locked || original.id !== next.id || next.rank === original.rank ||
    (next.rank !== null && !Number.isSafeInteger(next.rank))) throw conflict()
  await request(endpoint(name), 'POST', { versions: orderSnapshot(current), ids: [original.id] })
  const { item: live, _rev }: Result = (await request(path)).data
  if (!_rev || live.status !== 'published' || !live.liveRevisionId || live.draftRevisionId ||
    live.scheduledAt || live.id !== original.id || live.slug !== original.slug ||
    live.locale !== 'zh-TW' || live.translationGroup !== original.groupId || live.liveRevisionId !== original.liveRevisionId ||
    (name === 'products' && (JSON.stringify(live.data.categories) !== JSON.stringify(original.groups) ||
      JSON.stringify(live.data.related) !== JSON.stringify(original.related))) ||
    (name === 'product_categories' && JSON.stringify(live.data.parent) !== JSON.stringify(original.groups)) ||
    live.version !== original.version || live.updatedAt !== original.updatedAt ||
    numericRank(live.data.rank) !== original.rank) throw conflict()

  const saved: Result = (await request(path, 'PUT', { data: { rank: next.rank }, _rev })).data
  // In 1.8 the REST PUT response may be a re-read. A single draft stage
  // increments version exactly once. Never publish a concurrent re-read.
  const draft = saved.item
  if (!saved._rev || saved._rev === _rev || !draft.draftRevisionId ||
    draft.version !== live.version + 1 || draft.liveRevisionId !== live.liveRevisionId ||
    numericRank(draft.data.rank) !== next.rank || !contentUnchanged(live, draft)) throw conflict()
  const { item }: Result = (await request(path + '/publish', 'POST', { _rev: saved._rev })).data
  if (item.liveRevisionId !== draft.draftRevisionId || item.draftRevisionId || item.version !== draft.version + 1 ||
    numericRank(item.data.rank) !== next.rank || !contentUnchanged(live, item)) throw conflict()
  // Never adopt someone else's edits as the baseline for the remaining moves.
  const expected = { ...current, rows: current.rows.map(row => row.id === original.id ?
    { ...row, rank: next.rank, version: item.version, updatedAt: item.updatedAt, liveRevisionId: item.liveRevisionId } : row
  ).sort(compareRank) }
  const after = await loadOrder(name)
  if (JSON.stringify(orderSnapshot(after)) !== JSON.stringify(orderSnapshot(expected))) throw conflict()
  return after
}
