import {useLayoutEffect, useRef} from 'react'
import {ArrowLineUp, ArrowLineDown} from '@phosphor-icons/react'

export function Rank({ index, count, disabled, jump }: {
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
      input.focus({ preventScroll: true })
      input.select()
    }
    el.addEventListener('toggle', toggle)
    return () => { stop(); el.removeEventListener('toggle', toggle) }
  }, [index])
  function submit() {
    const input = panel.current!.querySelector('input')!
    if (input.reportValidity()) apply(input.valueAsNumber - 1)
  }
  function apply(to: number) {
    panel.current?.hidePopover()
    if (!disabled && to !== index) jump(to)
  }
  return <>
    <button type="button" onClick={() => { panel.current!.querySelector('input')!.value = String(index + 1) }} ref={trigger} className="rank-number" aria-label={'移動第 ' + (index + 1) + ' 位'}
      aria-haspopup="dialog" popoverTarget={key} disabled={disabled} title="指定位置">{index + 1}</button>
    <div popover="auto" id={key} ref={panel} className="rank-panel" role="dialog" aria-label="指定順位">
      <button type="button" disabled={!index} onClick={() => apply(0)}><ArrowLineUp size={17}/>移至最前</button>
      <button type="button" disabled={index === count - 1} onClick={() => apply(count - 1)}><ArrowLineDown size={17}/>移至最後</button>
      <div className="position">
        移至第<input type="number" form="cl-detached-rank" required min="1" max={count} inputMode="numeric"
          aria-label="指定順位" onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); submit() }
          }}/>位
        <button type="button" onClick={submit}>確定</button>
      </div>
    </div>
  </>
}
