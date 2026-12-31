import {useEffect, useState} from 'react'
import {compareRank} from '../sorting/rank.ts'

// The published list is paginated. Never commit a partial list or reuse it
// across editors. Keep the form's own selection intact if refresh fails.
export async function contentRows(collection, signal, all=false) {
  const query = new URLSearchParams({status:'published', locale:'zh-TW', limit:'100'})
  if (all) query.delete("status")
  const rows = [], seen = new Set()
  while (true) {
    const response = await fetch('/_emdash/api/content/'+collection+'?'+query, {
      signal, cache:'no-store', headers:{'X-EmDash-Request':'1'}
    })
    const {success, data} = await response.json()
    if (!response.ok || !success) throw Error()
    for (const item of data.items) {
      const row = all ? item.data : item.liveData ?? item.data
      if (all || item.status === 'published' && row.title_zh?.trim())
        rows.push({...row, draft:item.status !== 'published' || !!item.draftRevisionId, id:item.id, group:item.translationGroup, slug:item.slug})
    }
    if (!data.nextCursor) return rows.sort(compareRank)
    if (seen.has(data.nextCursor)) throw Error()
    seen.add(data.nextCursor)
    query.set('cursor', data.nextCursor)
  }
}

export const published = (collection,signal) => contentRows(collection,signal)

export function usePublished(collection, enabled=true) {
  const [attempt, retry] = useState(0)
  const [list, set] = useState(null)
  const path = location.pathname
  useEffect(() => {
    if (!enabled) return
    const request = new AbortController()
    const {signal} = request
    set(null)
    published(collection, signal).then(items => {
      if (!signal.aborted) set(items)
    }).catch(() => { if (!signal.aborted) set(false) })
    return () => request.abort()
  }, [collection, attempt, path, enabled])
  return {list, refresh:() => retry(n => n+1)}
}
