import { AsyncLocalStorage } from 'node:async_hooks'
import { env, withEnv } from 'cloudflare:workers'

// Only activated by a loopback probe. No SQL, parameters, identifiers or credentials logged.
// EmDash batches its Kysely statements, so count the metadata on each result, not batches.
type Totals = { queries: number; read: number; written: number; missing: number }
const counters = new AsyncLocalStorage<Totals>()
const original = new WeakMap<object, object>()

function count(result: { meta?: D1Meta }) {
  const n = counters.getStore()
  if (!n) return
  n.queries++
  if (typeof result.meta?.rows_read !== 'number' || typeof result.meta.rows_written !== 'number') {
    n.missing++
    return
  }
  n.read += result.meta.rows_read
  n.written += result.meta.rows_written
}

function observe<T extends D1Database | D1DatabaseSession | D1PreparedStatement>(target: T): T {
  const view = new Proxy(target, {
    get(obj, key) {
      const method = Reflect.get(obj, key, obj)
      if (typeof method !== 'function') return method
      if (key === 'withSession' || key === 'prepare' || key === 'bind') {
        return (...args: unknown[]) => observe(method.apply(obj, args))
      }
      if (key === 'batch') return async (statements: D1PreparedStatement[]) => {
        const results = await method.call(obj, statements.map(s => original.get(s) ?? s))
        results.forEach(count)
        return results
      }
      if (key === 'run' || key === 'all') return async (...args: unknown[]) => {
        const result = await method.apply(obj, args)
        count(result)
        return result
      }
      if (key === 'first' || key === 'raw' || key === 'exec') return (...args: unknown[]) => {
        count({})
        return method.apply(obj, args)
      }
      return method.bind(obj)
    },
  })
  original.set(view, target)
  return view
}

export async function measured(fetchPage: () => Response | Promise<Response>, offline: boolean) {
  const stats = { queries: 0, read: 0, written: 0, missing: 0 }
  const DB = (env as { DB?: D1Database }).DB
  if (!DB) throw Error('Missing local D1 binding')
  // Inject a *per-request* failure in the preview process, never touch the stored database.
  const unavailable = new Proxy(DB, {
    get(db, name) {
      if (name === 'prepare' || name === 'batch' || name === 'exec' || name === 'withSession') {
        return () => { throw new Error('Simulated lab DB outage') }
      }
      return Reflect.get(db, name, db)
    },
  })
  const calls: Record<string, number> = {}
  const track = (key: 'SESSION' | 'MEDIA') => {
    const binding = (env as Record<string, object>)[key]
    if (!binding) return {}
    return { [key]: new Proxy(binding, {
      get(obj, field) {
        const method = Reflect.get(obj, field, obj)
        if (typeof method !== 'function' || typeof field !== 'string') return method
        return (...args: unknown[]) => {
          const label = key + '.' + field
          calls[label] = (calls[label] ?? 0) + 1
          return method.apply(obj, args)
        }
      }
    }) }
  }
  const res = await counters.run(stats, () =>
    withEnv({ ...env, ...track('MEDIA'), ...track('SESSION'), DB: offline ? unavailable : observe(DB) }, fetchPage) as Response | Promise<Response>)
  const out = new Response(res.body, res)
  out.headers.set('x-lab-storage', JSON.stringify(calls))
  out.headers.set('x-lab-d1', JSON.stringify(stats))
  return out
}
