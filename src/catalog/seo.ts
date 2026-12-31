// No CMS or runtime dependencies. Callers map the fields of each catalogue
// and pass only *other* visible products with the same name in this language.
type Listing = {
  name: string
  variant: string
  identifier: string
  summary: string
  details: string[]
  titleOverride: string
  descriptionOverride: string
}

export function listingSeo(item: Listing, otherVariants: string[], separator: string) {
  const { name, variant, identifier, summary, details, titleOverride, descriptionOverride } = item
  const duplicate = otherVariants.length > 0
  const needsCode = duplicate && (!variant || otherVariants.includes(variant))
  const suffix = needsCode ? identifier : duplicate ? variant : ''
  const title = titleOverride || [name, suffix].filter(Boolean).join(' ')
  const identity = [name, variant, needsCode && identifier].filter(Boolean).join(' ')
  const description = descriptionOverride || summary || [identity, ...details].filter(Boolean).join(separator)
  return { title, description }
}
