import type { APIRoute } from 'astro'
import { absolute, language } from './model'
import { searchIndex, sitemapPaths } from './live'

const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' }

export const index: APIRoute = async ({ url }) => {
  try {
    return Response.json(await searchIndex(language(url)), { headers })
  } catch {
    return new Response(null, { status: 503, headers })
  }
}

export const sitemap: APIRoute = async ({ site }) => {
  try {
    const paths = await sitemapPaths()
    // Paths are fixed routes and validated, URL-encoded slugs, without query strings.
    const locations = paths.map(path => '<url><loc>' + absolute(site, path) + '</loc></url>')
    const xml = ['<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...locations, '</urlset>'].join('\n')
    return new Response(xml, { headers: { ...headers, 'Content-Type': 'application/xml; charset=utf-8' } })
  } catch {
    return new Response(null, { status: 503, headers })
  }
}
