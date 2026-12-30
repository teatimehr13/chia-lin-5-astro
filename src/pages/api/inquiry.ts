import type { APIRoute } from 'astro'
import { preview } from '../../inquiry/preview'
import { getCatalogue } from '../../site/catalogue'

export const prerender = false
export const POST: APIRoute = ({ request }) => preview(request, (lang,codes)=>getCatalogue(lang,undefined,codes,false))
