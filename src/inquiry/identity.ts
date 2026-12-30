import {str, type Row} from '../catalog/model'

// Opaque change detector, not authentication. Both languages see the same
// selection, even when a local display ID or the list order differs.
export async function selectionVersion(row:Row) {
  const input = JSON.stringify(['code','title_zh','title_en','specification_zh','specification_en','nhi']
    .map(key=>str(row[key])))
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return Array.from(new Uint8Array(hash,0,16), byte=>byte.toString(16).padStart(2,'0')).join('')
}
