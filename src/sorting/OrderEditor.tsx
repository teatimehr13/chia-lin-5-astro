import { useEffect, useRef, useState } from 'react'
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
  const [dragTo, setDragTo] = useState<number>()
  const [typing, setTyping] = useState<Entry>()
  const dialog = useRef<HTMLDialogElement>(null)
  const summary = useRef<HTMLDialogElement>(null)
  const [published, setPublished] = useState<Outcome[]>([])
  const [failure, setFailure] = useState<Outcome>()
  const initial = new Map(data.rows.map(row => [row.id, row]))
  const edited = data.rows.map(row => Object.hasOwn(changes, row.id)
    ? { ...row, rank: numericRank(changes[row.id]) } : row)
  const dirty = edited.filter(row => row.rank !== initial.get(row.id)?.rank)
  const pending = dirty.filter(row => row.id !== failure?.row.id)
  const invalid = Object.values(changes).some(s => s !== '' && (!/^-?\d+$/.test(s) || !Number.isSafeInteger(Number(s))))
  // Preserve the row under the caret until the full number has been entered.
  const categories = tree ? [...edited].sort(compareRank) : data.categories
  const category = new Map(categories.map(row => [row.groupId, row]))
  const parentOf = (row: Entry) => category.has(row.groups[0]) ? row.groups[0] : ''
  const siblings = edited.filter(row => !tree || parentOf(row) === group)
    .sort((a, b) => compareRank(typing?.id === a.id ? typing : a, typing?.id === b.id ? typing : b))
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
    if (!products) requestAnimationFrame(() => document.getElementById(siblings[from].id)?.scrollIntoView({ block: 'nearest' }))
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
      summary.current?.showModal()
    } finally { setBusy(false) }
  }

  return <>
    {!products && <p className="help">{tree ? '主分類與各組子分類分開排序。' : '中英文共用分類順序。'}數字小的在前，空白排最後，同值依網址代稱排序。</p>}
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
    {products ? <>
      <ProductTable inline={!!onExit} results={results} count={siblings.length} changed={new Set(dirty.map(row => row.id))}
        frozen={frozen} stale={stale} filter={JSON.stringify([search, group])} move={move} notice={notice}
        cancel={() => { setChanges({}); setNotice(''); onExit?.() }}
        confirm={() => { dialog.current?.showModal(); dialog.current?.querySelector('ul')?.scrollTo(0, 0) }}/>
      {(published.length > 0 || failure) && <button onClick={() => summary.current?.showModal()}>逐筆結果</button>}
    </> : <>
    <div className="sheet">
      <div className="columns" aria-hidden="true"><span>位置</span><span>名稱</span><span>排序值</span><span>移動</span><span>指定位置</span></div>
      {results.map(({row, index}) => {
        const skip = !!row.locked || frozen
        const disabled = skip || invalid
        const changed = initial.get(row.id)?.rank !== row.rank
        const title = label(row)
        return <div className={'row' + (changed ? ' changed' : '') + (dragTo === index ? ' over' : '')}
          key={row.id} id={row.id} data-position={index + 1} data-slug={row.slug}>
          <span className="position">
            <button className="grip" title="拖曳排序，或按上下鍵移動" aria-label={'拖曳 ' + title} disabled={disabled}
              onKeyDown={e => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault()
                  move(index, index + (e.key === 'ArrowDown' ? 1 : -1))
                }
              }}
              onPointerDown={e => {
                if (!e.isPrimary || e.button !== 0) return
                e.currentTarget.setPointerCapture(e.pointerId)
                setDragTo(index)
              }}
              onPointerMove={e => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
                const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-position]')
                setDragTo(hit ? Number(hit.dataset.position) - 1 : undefined)
                if (e.clientY < 70 || e.clientY > innerHeight - 110) window.scrollBy(0, e.clientY < 70 ? -22 : 22)
              }}
              onPointerUp={() => { if (dragTo !== undefined) move(index, dragTo); setDragTo(undefined) }}
              onLostPointerCapture={() => setDragTo(undefined)}>⠿</button>{index + 1}
          </span>
          <div className="title"><b>{title}</b><small>{row.english || row.slug}</small>
            {row.locked && <strong>{row.locked} · 無法調整</strong>}</div>
          <label className="value"><span>排序值</span>
            <input type="text" inputMode="numeric" aria-label={'排序值 ' + title} placeholder="未設定" disabled={skip}
              onFocus={() => setTyping(row)} onBlur={() => setTyping(undefined)}
              onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
              value={changes[row.id] ?? String(row.rank ?? '')} onChange={e => {
                const value = e.target.value.trim()
                setChanges(previous => ({ ...previous, [row.id]: value }))
                setNotice('')
              }} />
          </label>
          <div className="moves">
            <button disabled={disabled || !index} onClick={() => move(index, 0)}>最前</button>
            <button disabled={disabled || !index} onClick={() => move(index, index - 1)}>上移</button>
            <button disabled={disabled || index === siblings.length - 1} onClick={() => move(index, index + 1)}>下移</button>
            <button disabled={disabled || index === siblings.length - 1} onClick={() => move(index, siblings.length - 1)}>最後</button>
          </div>
          <form onSubmit={e => {
            e.preventDefault()
            move(index, Number(new FormData(e.currentTarget).get('position')) - 1)
          }}>
            <input type="number" name="position" key={index} min="1" max={siblings.length} required
              disabled={disabled} aria-label={'指定位置 ' + title} defaultValue={index + 1} />
            <button disabled={disabled}>移至</button>
          </form>
        </div>
      })}
      {!results.length && <p className="empty">{busy ? '正在讀取清單…' : '沒有符合條件的已發布項目。'}</p>}
    </div>
    <footer>
      <output aria-live="polite" className={invalid || stale ? 'warning' : ''}>{invalid ? '請填入整數，或清空排序值。' : notice ||
        (dirty.length ? '已變更 ' + dirty.length + ' 筆' : '拖曳左側把手，或輸入排序值。')}</output>
      {(published.length > 0 || failure) && <button onClick={() => summary.current?.showModal()}>逐筆結果</button>}
      {stale ? <a href={ '/catalog-order/?collection=' + name }>重新讀取</a> : <>
        <button disabled={busy || (!dirty.length && !invalid)} onClick={() => { setChanges({}); setNotice('已取消尚未儲存的變更。') }}>取消變更</button>
        <button className="primary" disabled={busy || !dirty.length || invalid}
          onClick={() => { dialog.current?.showModal(); dialog.current?.querySelector('ul')?.scrollTo(0, 0) }}>
          逐筆確認{dirty.length ? ' (' + dirty.length + ')' : ''}</button>
      </>}
    </footer>
    </>}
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
