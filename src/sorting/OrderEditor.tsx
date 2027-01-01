import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { compareRank, moveRank, numericRank, lineage, type Entry, type Collection, type OrderData } from './rank'
import ProductTable from './ProductTable'
import { loadOrder, publishRank } from './save'

const label = (row: Entry) => [row.code && '＃' + row.code, row.title || row.slug].filter(Boolean).join('　')
const rankText = (rank: number | null) => rank === null ? '未設定' : String(rank)
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\s-]/g, '')
const errorMessage = (error: unknown) => error instanceof TypeError || error instanceof SyntaxError ?
  '未收到完整回應，請檢查連線' : error instanceof Error ? error.message : '讀取失敗'
type Outcome = { row: Entry, status: string }

export default function OrderEditor({ name, onExit }: { name: Collection, onExit?: () => void }) {
  const products = name === 'products'
  const tree = name === 'product_categories'
  const [data, setData] = useState<OrderData>({ rows: [], categories: [] })
  const [changes, setChanges] = useState<Record<string, string>>({})
  const [search, setSearch] = useState('')
  const [group, setGroup] = useState('')
  const [busy, setBusy] = useState(true)
  const [stale, setStale] = useState(false)
  const [notice, setNotice] = useState('讀取中…')
  const dialog = useRef<HTMLDialogElement>(null)
  const summary = useRef<HTMLDialogElement>(null)
  const [published, setPublished] = useState<Outcome[]>([])
  const [failure, setFailure] = useState<Outcome>()
  useLayoutEffect(() => {
    if (failure && !summary.current?.open) summary.current?.showModal()
  }, [failure])
  const initial = new Map(data.rows.map(row => [row.id, row]))
  const edited = data.rows.map(row => Object.hasOwn(changes, row.id)
    ? { ...row, rank: numericRank(changes[row.id]) } : row)
  const dirty = edited.filter(row => row.rank !== initial.get(row.id)?.rank)
  const pending = dirty.filter(row => row.id !== failure?.row.id)
  const invalid = Object.values(changes).some(s => s !== '' && (!/^-?\d+$/.test(s) || !Number.isSafeInteger(Number(s))))
  const categories = tree ? [...edited].sort(compareRank) : data.categories
  const category = new Map(categories.map(row => [row.groupId, row]))
  const parentOf = (row: Entry) => category.has(row.groups[0]) ? row.groups[0] : ''
  const siblings = edited.filter(row => !tree || parentOf(row) === group)
    .sort(compareRank)
  const paths = new Map(categories.map(row => [row.groupId, lineage(row, r => category.get(r.groups[0]))]))
  const parents = new Set(categories.map(parentOf))
  const hasGroup = (row: Entry) => !products || !group ||
    row.groups.some(key => paths.get(key)?.some(item => item.groupId === group))
  const results = siblings.map((row, index) => ({ row, index })).filter(({ row }) => hasGroup(row) &&
    normalize([row.code, row.nhi, row.title, row.english, row.slug].join(' ')).includes(normalize(search)))
  const frozen = busy || stale
  const locked = data.rows.filter(row => row.locked).length
  useEffect(() => {
    if (published.length && !dirty.length && !busy && !stale) onExit?.()
  }, [published.length, dirty.length, busy, stale, onExit])

  useEffect(() => {
    loadOrder(name).then(data => { setData(data); setNotice('') })
      .catch(err => { setNotice(errorMessage(err)); setStale(true) }).finally(() => setBusy(false))
  }, [name])
  useEffect(() => {
    if (!dirty.length && !invalid) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty.length, invalid])

  function move(from: number, to: number) {
    if (frozen || invalid || from === to) return false
    const list = moveRank(siblings, from, to)
    if (!list) {
      setNotice('此位置受待審草稿或同值排序限制，請先覆核草稿或改選其他位置。')
      return false
    }
    setChanges(current => {
      const next = { ...current }
      for (const item of list) next[item.id] = String(item.rank ?? '')
      return next
    })
    setNotice('已將 ' + label(siblings[from]) + ' 移至第 ' + (to + 1) + ' 位。')
    return true
  }

  async function save() {
    dialog.current?.close()
    if (frozen || invalid || !dirty.length) return
    const [row, ...remaining] = dirty
    setBusy(true)
    setNotice('正在核對並發布「' + label(row) + '」…')
    try {
      const after = await publishRank(name, data, initial.get(row.id)!, row)
      setData(after)
      setPublished(list => [...list, { row, status: '已發布並核對' }])
      setChanges(Object.fromEntries(remaining.map(r => [r.id, String(r.rank ?? '')])))
      setNotice('已發布 1 筆排序。' + (remaining.length ? '另有 ' + remaining.length + ' 筆尚未送出。' : ''))
    } catch (error) {
      // A lost response can mean either a pending draft or a completed publish.
      // Show observed state only. Do not retry a write or discard a draft.
      const observed = await loadOrder(name).then(result => result.rows.find(r => r.id === row.id)).catch(() => undefined)
      const status = observed ? '目前公開值 ' + rankText(observed.rank) + '，' + (observed.locked || '無待審草稿') :
        '無法確認目前狀態，請到後台核對'
      setFailure({ row, status })
      setNotice(errorMessage(error) + '。已停止，請核對逐筆結果並重新讀取。')
      setStale(true)
    } finally { setBusy(false) }
  }

  return <>
    <div className="filters">
      <input type="search" aria-label="搜尋" placeholder={products ? '搜尋品名、品號或健保碼' : '搜尋分類名稱'}
        value={search} onChange={e => setSearch(e.target.value)} />
      {(tree || products) && <select aria-label={products ? '篩選分類' : '排序層級'} value={group}
        onChange={e => { setGroup(e.target.value); setSearch('') }}>
        <option value="">{products ? '所有分類' : '主分類'}</option>
        {categories.filter(p => !tree || parents.has(p.groupId)).map(p =>
          <option key={p.id} value={p.groupId}>
            {paths.get(p.groupId)?.map(c => c.title).reverse().join(' › ')}
            {tree ? ' 的子分類' : parents.has(p.groupId) ? '（全部）' : ''}
          </option>)}
      </select>}
      <span>{results.length} / {siblings.length} 筆</span>
    </div>
    {locked > 0 && <p className="warning">清單內有 {locked} 筆草稿、排程或版本未確認，已鎖定。只列出正式內容。</p>}
    <ProductTable collection={name} results={results} count={siblings.length} changed={new Set(dirty.map(row => row.id))}
        frozen={frozen} stale={stale} filter={JSON.stringify([search, group])} move={move} notice={notice}
        cancel={() => { setChanges({}); setNotice(''); onExit?.() }}
        confirm={() => { dialog.current?.showModal(); dialog.current?.querySelector('ul')?.scrollTo(0, 0) }}/>
      {(published.length > 0 || failure) && <button onClick={() => summary.current?.showModal()}>逐筆結果</button>}
    <dialog ref={dialog} aria-label="確認排序">
      <h2>確認發布 1 筆排序</h2>
      <p>只發布下列第一筆。其他變更須另行確認，可能包含篩選範圍外的項目。取消不會回復已發布的排序。</p>
      <ul>{dirty.map((row, i) => <li key={row.id}><span>{i ? '未送出' : '本次發布'} · {label(row)}<small>{row.slug}</small></span>
        <b>{rankText(initial.get(row.id)!.rank)} → {rankText(row.rank)}</b></li>)}</ul>
      <div><button onClick={() => dialog.current?.close()}>返回調整</button>
        <button className="primary" onClick={save}>確認發布</button></div>
    </dialog>
    <dialog ref={summary} aria-label="逐筆結果">
      <h2>本頁操作結果</h2>
      {failure && <p className="warning">{notice} 如有待審草稿，請先至後台確認內容與版本。</p>}
      <ul>{[...(failure ? [failure] : []), ...published, ...pending.map(row => ({ row, status: '尚未送出' }))]
        .map(({ row, status }, i) => <li key={i}><span>{label(row)}<small>{row.slug} · 目標值 {rankText(row.rank)}</small>
          <strong>{status}</strong></span></li>)}</ul>
      <div><button onClick={() => summary.current?.close()}>關閉</button></div>
    </dialog>
  </>
}
