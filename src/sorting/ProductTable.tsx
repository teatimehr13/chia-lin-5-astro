import { useLayoutEffect, useRef, useState } from 'react'
import { DndContext, closestCenter, PointerSensor, KeyboardSensor, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy, useSortable, sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { DotsSixVertical, ArrowsDownUp, Check, ArrowLineUp, ArrowLineDown } from '@phosphor-icons/react'
import { Pagination } from '@cloudflare/kumo/components/pagination'
import type { Entry } from './rank'

const labels = { navigation: '商品分頁', firstPage: '第一頁', previousPage: '上一頁', nextPage: '下一頁',
  lastPage: '最後一頁', pageNumber: '頁碼', pageSize: '每頁筆數' }
type Result = { row: Entry, index: number }
type Move = (from: number, to: number) => boolean

function Rank({ index, count, disabled, jump }: {
  index: number, count: number, disabled: boolean, jump: (to: number) => void
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const key = 'rank-' + index
  useLayoutEffect(() => {
    const el = panel.current!
    const place = () => {
      const rect = trigger.current!.getBoundingClientRect()
      el.style.left = Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, rect.left)) + 'px'
      el.style.top = Math.max(8, rect.bottom + el.offsetHeight + 14 > innerHeight
        ? rect.top - el.offsetHeight - 6 : rect.bottom + 6) + 'px'
    }
    const stop = () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
    const toggle = () => {
      if (!el.matches(':popover-open')) return stop()
      place()
      window.addEventListener('scroll', place, true)
      window.addEventListener('resize', place)
      const input = el.querySelector('input')!
      input.value = String(index + 1)
      input.focus({ preventScroll: true })
      input.select()
    }
    el.addEventListener('toggle', toggle)
    return () => { stop(); el.removeEventListener('toggle', toggle) }
  }, [index])
  function apply(to: number) {
    panel.current?.hidePopover()
    if (!disabled && to !== index) jump(to)
  }
  return <>
    <button ref={trigger} className="rank-number" aria-label={'移動第 ' + (index + 1) + ' 位'}
      aria-haspopup="dialog" popoverTarget={key} disabled={disabled} title="指定位置">{index + 1}</button>
    <div popover="auto" id={key} ref={panel} className="rank-panel" role="dialog" aria-label="移動商品">
      <button disabled={!index} onClick={() => apply(0)}><ArrowLineUp size={17}/>移至最前</button>
      <button disabled={index === count - 1} onClick={() => apply(count - 1)}><ArrowLineDown size={17}/>移至最後</button>
      <form onSubmit={e => {
        e.preventDefault()
        apply(e.currentTarget.querySelector('input')!.valueAsNumber - 1)
      }}>
        移至第<input type="number" required min="1" max={count} inputMode="numeric" aria-label="指定順位"/>位
        <button>確定</button>
      </form>
    </div>
  </>
}

function ProductRow({ row, index, edit, disabled, count, changed, move }: Result & {
  edit: boolean, disabled: boolean, count: number, changed: boolean, move: Move
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: row.id, disabled: { draggable: !edit || disabled, droppable: !edit } })
  const name = row.title || row.slug
  return <tr ref={setNodeRef} data-slug={row.slug} data-position={index + 1} id={row.id}
    className={isDragging ? 'moving' : changed ? 'changed' : ''}
    style={{ transform: transform ? 'translateY(' + transform.y + 'px)' : undefined, transition }}>
    {edit && <td className="handle"><button className="grip" ref={setActivatorNodeRef} {...attributes}
      {...listeners} disabled={disabled} aria-label={'拖曳 ' + name}><DotsSixVertical size={22} weight="bold"/></button></td>}
    <td className="rank">{edit ? <Rank index={index} count={count} disabled={disabled}
      jump={to => move(index, to)}/> : index + 1}</td>
    <td className="thumb">{row.photo && <img alt="" loading="lazy" draggable={false} src={row.photo}/>}</td>
    <td className="code">{row.code || '—'}</td>
    <td className="title">{name}<small>{[row.code, row.spec].filter(Boolean).join(' · ')}</small>
      {row.locked && <strong>{row.locked} · 無法調整</strong>}</td>
    <td className="spec">{row.spec || '—'}</td>
  </tr>
}

type Props = {
  inline: boolean
  results: Result[], count: number, changed: Set<string>, frozen: boolean, filter: string,
  move: Move, cancel: () => void, confirm: () => void, notice: string, stale: boolean
}

export default function ProductTable({ inline, results, count, changed, frozen, filter, move, cancel, confirm, notice, stale }: Props) {
  const [edit, setEdit] = useState(inline)
  const [size, setSize] = useState(20)
  const [offset, setOffset] = useState(0)
  const [target, setTarget] = useState('')
  const table = useRef<HTMLTableElement>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const total = results.length
  const page = Math.min(Math.floor(offset / size) + 1, Math.max(1, Math.ceil(total / size)))
  const start = (page - 1) * size
  const visible = results.slice(start, start + size)

  useLayoutEffect(() => { setOffset(0) }, [filter])
  // The entered position is global. Locate the moved ID again in the filtered list.
  useLayoutEffect(() => {
    if (!target) return
    const pos = results.findIndex(item => item.row.id === target)
    if (pos >= 0 && (pos < start || pos >= start + size)) return setOffset(pos)
    const tr = document.getElementById(target)
    tr?.scrollIntoView({ block: 'center' })
    tr?.querySelector<HTMLButtonElement>('.rank-number')?.focus({ preventScroll: true })
    const highlight = 'color-mix(in srgb, var(--color-kumo-brand) 16%, var(--color-kumo-base))'
    tr?.animate([{ backgroundColor: highlight }, { backgroundColor: highlight, offset: .45 },
      { backgroundColor: 'transparent' }], 1600)
    setTarget('')
  }, [target, results, start, size])

  function jump(from: number, to: number) {
    const item = visible.find(item => item.index === from)
    if (!item || !move(from, to)) return false
    setTarget(item.row.id)
    return true
  }
  function navigate(next: number) {
    setOffset(next)
    if (table.current!.parentElement!.getBoundingClientRect().top < 0)
      requestAnimationFrame(() => table.current?.parentElement?.scrollIntoView({block: 'start'}))
  }
  return <section className={'product-table' + (edit ? ' editing' : '')}>
    <div className="toolrow">
      <h2>商品列表 <span>{total}</span></h2>
      {notice && <output className={stale ? 'warning' : ''}>{notice}</output>}
      <div>{stale ? <a href={inline ? location.href : '/catalog-order/?collection=products'}>重新讀取</a> : edit ? <>
        <button className="cancel" disabled={frozen} onClick={() => { cancel(); setEdit(false) }}>取消</button>
        <button className="accent" disabled={frozen || !changed.size} onClick={confirm}><Check size={16}/>儲存順序</button>
      </> : <button className="accent" disabled={frozen || count < 2} onClick={() => setEdit(true)}>
        <ArrowsDownUp size={17}/>調整順序</button>}</div>
    </div>
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
      const from = visible.find(item => item.row.id === active.id)
      const to = visible.find(item => item.row.id === over?.id)
      if (edit && from && to) move(from.index, to.index)
    }}>
      <table ref={table} aria-label="嘉林商品">
        <thead><tr>{edit && <th className="handle" aria-label="拖曳"/>}
          <th className="rank">{edit ? '順序' : '序號'}</th><th className="thumb">圖片</th>
          <th className="code">品號</th><th className="title">商品名稱</th><th className="spec">規格</th>
        </tr></thead>
        <SortableContext items={visible.map(item => item.row.id)} strategy={verticalListSortingStrategy}>
          <tbody>{visible.map(item => <ProductRow key={item.row.id} {...item} count={count} edit={edit}
            disabled={!!item.row.locked || frozen} changed={changed.has(item.row.id)} move={jump}/>)}</tbody>
        </SortableContext>
      </table>
    </DndContext>
    {!total && !frozen && <p className="empty">沒有符合條件的已發布項目。</p>}
    {total > 0 && <div className="page-end">
      <Pagination page={page} perPage={size} totalCount={total} labels={labels}
        setPage={n => navigate((n - 1) * size)} className="flex-wrap gap-y-3">
        <Pagination.Info>{({ pageShowingRange, totalCount }) =>
          <span role="status">顯示 {pageShowingRange} / {totalCount} 筆</span>}</Pagination.Info>
        <Pagination.Separator className="hidden sm:block"/>
        <Pagination.PageSize label="每頁" value={size} options={[20, 50, 100]}
          onChange={n => { setSize(n); navigate(start) }}/>
        <Pagination.Controls key={size} pageSelector={Math.ceil(total / size) <= 100 ? 'dropdown' : 'input'}
          className="basis-full sm:basis-auto"/>
      </Pagination>
    </div>}
  </section>
}
