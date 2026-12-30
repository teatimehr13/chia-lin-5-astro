import { secureCompare } from '@emdash-cms/auth'

const denied = () => Response.json({ success:false, error:{
  code:'RESTRICTED_CHANNEL', message:'本網站不開放這個操作。'
} }, { status:403, headers:{ 'Cache-Control':'private, no-store', 'Referrer-Policy':'no-referrer' } })

// Only the operator's private, time-limited setup client injects this header.
// Never put the secret in a URL, public configuration, bundle or site cookie.
function withinWindow(until) {
  if (typeof until !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(until)) return false
  const left = Date.parse(until) - Date.now()
  return left > 0 && left <= 900000
}

function setupWindow(request, env) {
  const secret = env?.CHIA_SETUP_SECRET
  const provided = request.headers.get('x-chia-setup')
  return withinWindow(env?.CHIA_SETUP_UNTIL) && /^[a-f0-9]{64}$/.test(secret) &&
    /^[a-f0-9]{64}$/.test(provided) && secureCompare(secret, provided)
}

// Run before EmDash, including the routes its middleware handles directly.
export function authBoundary(request, site, devLab = false, env = {}) {
  const url = new URL(request.url)
  let path
  try { path = decodeURI(url.pathname).replace(/\/$/,'') } catch { return denied() }
  if (/^\/+\.well-known\/oauth-(?:protected-resource|authorization-server)/i.test(path)) return denied()
  if (!/^\/+(?:_emdash|(?:api\/+)?catalog-order)(?:\/|$)/i.test(path)) return
  const expected = site && new URL(site)
  if (!expected || url.origin !== expected.origin ||
      (url.protocol !== 'https:' && url.hostname !== 'localhost') ||
      (request.headers.has('host') && request.headers.get('host') !== url.host) ||
      /\/\/|%2f|%5c|%25|\/$/i.test(path)) return denied()
  const origin = request.headers.get('origin')
  const from = request.headers.get('sec-fetch-site')
  const write = !['GET','HEAD'].includes(request.method)
  if (origin !== null && origin !== url.origin ||
      write && (origin !== url.origin || from && from !== 'same-origin' ||
      request.headers.get('x-emdash-request') !== '1')) return denied()
  if (devLab && url.protocol === 'http:' && url.hostname === 'localhost') return
  if (request.headers.has('authorization')) return denied()
  if (/^\/_emdash\/(?:admin|api)\/setup(?:\/|$)/i.test(path)) {
    const allowed = write ? request.method === 'POST' && /^\/_emdash\/api\/setup(?:\/admin(?:\/verify)?)?$/.test(path)
      : /^\/_emdash\/(?:admin\/setup|api\/setup\/status)$/.test(path)
    if (!allowed || !setupWindow(request,env)) return denied()
    return
  }
  if (/^\/_emdash\/(?:oauth|\.well-known)(?:\/|$)/i.test(path)) return denied()
  const route = path.match(/^\/_emdash\/api\/(.*)$/i)?.[1]
  if (!route) return
  // Restrict SMTP and re-enabling to the designated account in the private
  // recovery window. Do not send invitations or create editorial notifications
  // while a recovery transport is available. Native admin checks still apply.
  const recovery = env?.CHIA_REENABLE_USER || env?.CHIA_REENABLE_UNTIL || env?.EMAIL_SMTP_HOST
  const target = route.match(/^admin\/users\/([^/]+)\/(enable|send-recovery)$/i)
  if (target && (recovery || target[2].toLowerCase()==='enable') &&
      (target[1] !== env?.CHIA_REENABLE_USER || !withinWindow(env?.CHIA_REENABLE_UNTIL))) return denied()
  if (write && recovery && !target && !/^auth\/(?:passkey(?:\/|$)|me$|logout$|magic-link\/verify$)/.test(route)) return denied()
  if (/^(?:dev|auth\/(?:dev-bypass|signup|oauth|handover|magic-link\/send)|oauth|mcp|snapshot|import|comments|typegen|site\/domain-proof|settings\/(?:backups|email|domain)|admin\/(?:api-tokens|oauth-clients|allowed-domains|transfer))(?:\/|$)/i.test(route)) return denied()
  if (write && /^(?:settings|admin\/(?:hooks|plugins|themes|core-update))(?:\/|$)/i.test(route)) return denied()
}
