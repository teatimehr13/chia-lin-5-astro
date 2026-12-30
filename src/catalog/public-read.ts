import { getRequestContext, runWithContext } from 'emdash'
import { str, type Row } from './model.ts'

// EmDash may overlay draft revisions even on a published collection in edit/preview mode.
// Only product detail may inherit a middleware-verified, product-scoped preview.
export function read<T>(load: () => Promise<T>, allowProductPreview = false) {
  const context = getRequestContext()
  if (!context?.editMode && !context?.preview) return load()
  const preview = allowProductPreview && context.preview?.collection === 'products' ? context.preview : undefined
  return runWithContext({ ...context, editMode: false, preview }, load)
}

export const groupId = (row:Row) => str(row.translationGroup) || str(row.id)
