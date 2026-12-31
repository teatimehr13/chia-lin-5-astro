import { createRoot } from 'react-dom/client'
import type { Collection } from './rank'
import OrderEditor from './OrderEditor'
import styles from './order.css?inline'

// Preserve the native list (including its search, filters and page) under the editor.
export function mountOrder(main: HTMLElement, button: HTMLButtonElement, name: Collection, dispose: () => void) {
  const top = main.scrollTop
  const host = document.createElement('div')
  host.dataset.clOrder = ''
  const style = document.createElement('style')
  style.textContent = `
    [data-cl-order] { --ink:var(--color-kumo-brand); --line:var(--color-kumo-line); color:var(--text-color-kumo-default); font-size:15px; }
    @scope ([data-cl-order]) { ${styles} }
    [data-cl-order] .product-table .toolrow { top:-1.5rem; }
    [data-cl-order] .page-end { bottom:-1.5rem; }
  `
  const body = document.createElement('div')
  host.appendChild(style)
  host.appendChild(body)
  main.appendChild(host)
  main.scrollTop = 0
  const root = createRoot(body)
  let closed = false
  function close() {
    if (closed) return
    closed = true
    dispose()
    host.remove()
    queueMicrotask(() => root.unmount())
    if (button.isConnected) {
      main.scrollTop = top
      button.focus({ preventScroll: true })
    }
  }
  root.render(<OrderEditor name={name} onExit={close}/>)
  return { name, close, connected: () => host.isConnected }
}
