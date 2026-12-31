type Ranked = { rank?: unknown, slug?: unknown }

// Walk the real parent links. A migrated third level must remain reachable.
export function lineage<T>(row: T | undefined, parent: (value: T) => T | undefined) {
  const chain = new Set<T>()
  while (row && !chain.has(row)) {
    chain.add(row)
    row = parent(row)
  }
  return [...chain]
}

export function numericRank(value: unknown) {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

// Identical on the server and in the browser, independent of UI locale.
export function compareRank(a: Ranked, b: Ranked) {
  const x = numericRank(a.rank) ?? Infinity
  const y = numericRank(b.rank) ?? Infinity
  const left = String(a.slug ?? '')
  const right = String(b.slug ?? '')
  return x - y || (left < right ? -1 : left > right ? 1 : 0)
}

export type Movable = { rank: number | null, slug: string, locked: string }
export type Entry = Movable & {
  id: string, groupId: string, version: number, updatedAt: string,
  title: string, english: string, code?: string, nhi?: string, groups: string[],
  photo?: string, spec?: string,
  liveRevisionId: string | null, related: string[]
}
export type OrderData = { rows: Entry[], categories: Entry[] }
export function orderSnapshot(data: OrderData) {
  return [data.rows, data.categories].map(rows => rows.map(r => [
    r.id, r.groupId, r.slug, r.version, r.updatedAt, r.liveRevisionId, r.locked, r.rank, r.groups, r.related
  ]))
}
export const collections = { products: '商品', product_categories: '藥品分類', news_categories: '消息分類' }
export type Collection = keyof typeof collections

// Find the smallest editable range around the insertion point. Preserve
// unrelated ranks (including trailing blanks) instead of renumbering a page.
export function moveRank<T extends Movable>(rows: T[], from: number, to: number): T[] | null {
  if (!rows[from] || !rows[to] || rows[from].locked) return null
  if (from === to) return rows
  const target = [...rows]
  target.splice(to, 0, ...target.splice(from, 1))
  const fits = (a: Movable | undefined, b: Movable | undefined) => !a || !b || compareRank(a, b) < 0
  const blank = { ...target[to], rank: null }
  if (target[to - 1]?.rank === null && fits(target[to - 1], blank) && fits(blank, target[to + 1])) {
    target[to] = blank
    return target
  }
  // With a dense run, two consecutive items may share a value precisely
  // when their slugs are already ascending. A locked neighbour is a bound.
  const offsets = [0]
  for (let i = 1; i < target.length; i++)
    offsets.push(offsets[i - 1] + Number(target[i - 1].slug >= target[i].slug))
  let first = to, last = to
  while (first > 0 && !target[first - 1].locked) first--
  while (last + 1 < target.length && !target[last + 1].locked) last++
  for (let width = 0; width <= last - first; width++) {
    for (let i = Math.max(first, to - width); i <= Math.min(last - width, to); i++) {
      const j = i + width, before = target[i - 1], after = target[j + 1]
      if (before?.rank === null) continue
      const low = before ? before.rank + Number(before.slug >= target[i].slug) : Number.MIN_SAFE_INTEGER
      const high = after?.rank == null ? Number.MAX_SAFE_INTEGER :
        after.rank - Number(target[j].slug >= after.slug)
      const compact = high - low < width
      const distance = compact ? offsets[j] - offsets[i] : width
      if (high - low < distance) continue
      const preferred = before ? before.rank + 1 : (after?.rank ?? width + 1) - width - 1
      const base = Math.max(low, Math.min(preferred, high - distance))
      for (let k = i; k <= j; k++)
        target[k] = { ...target[k], rank: base + (compact ? offsets[k] - offsets[i] : k - i) }
      return target
    }
  }
  return null
}
