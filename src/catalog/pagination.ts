import type { Lang } from './model'
import { localPath } from './model'

export const pageSizes = [12,24,48] as const
export function navigation(url: URL, path: string, total: number, lang:Lang, query?:string) {
  const size = pageSizes.find(n=>String(n)===url.searchParams.get('size')) ?? 24
  const raw = url.searchParams.get('page') ?? '1'
  const page = Number(raw)
  const pages = Math.max(1,Math.ceil(total/size))
  if(!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(page) || page>pages) return
  function href(p:number, n:number=size, language:Lang=lang) {
    const args = new URLSearchParams()
    if (query) args.set('q', query)
    if (n!==24) args.set('size',String(n))
    if (p>1) args.set('page',String(p))
    return localPath(language,path)+(args.size?'?'+args:'')
  }
  return {page,pages,size,total,start:(page-1)*size,href}
}
export type Navigation = NonNullable<ReturnType<typeof navigation>>
