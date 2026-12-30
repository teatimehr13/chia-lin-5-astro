// Node 24. No live request on import, during tests, or without the explicit CLI flag.
// The local runner passes non-secret control-plane expectations on stdin. Never
// print those, a URL, a raw error, response headers, a body or a request ID.
import { request } from 'node:https'

const target = /^https:\/\/chia-lin-trial-p6a(?:dr)?\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/
const teamDomain = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/
const fileName = /^[\w-]{1,100}(?:\.[\w-]{1,64})?\.(?:jpe?g|png|webp|avif|gif)$/i
const assetPath = /^\/_astro\/[\w-][\w.-]{0,140}\.(?:m?js|css)$/
const matches = (value, pattern) => typeof value === 'string' && pattern.test(value)
const reject = () => { throw Error('Rejected ingress input') }

function plan(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    Object.keys(input).some(key => !['origin','team','aud','asset','media','versionPrefixes'].includes(key))) reject()
  const {origin, team, aud, asset, media, versionPrefixes = []} = input
  if (!matches(origin,target) || origin.endsWith('.offline6a.workers.dev') ||
    !matches(team,teamDomain) || !matches(aud,/^[a-f0-9]{64}$/) ||
    (asset !== undefined && !matches(asset,assetPath)) ||
    (media !== undefined && !matches(media,fileName)) ||
    !Array.isArray(versionPrefixes) || versionPrefixes.length > 16 ||
    new Set(versionPrefixes).size !== versionPrefixes.length ||
    versionPrefixes.some(prefix => !matches(prefix,/^[a-f0-9]{8}$/))) reject()

  const file = '/_emdash/api/media/file/' + (media ?? 'p6a-probe.webp')
  const image = '/_image?' + new URLSearchParams({href:file, w:'320', q:'85', f:'webp', fit:'scale-down'})
  const routes = [
    ['home','/'], ['home-en','/en/'], ['products','/products/'], ['products-en','/en/products/'],
    ['contact','/contact/'], ['contact-en','/en/contact-us/'],
    ['robots','/robots.txt'], ['sitemap','/sitemap.xml'],
    ['css','/mix/site.css'], ['script','/mix/site.js'], ['photo','/optimized/briefing.webp-1024.webp'],
    ['font','/mix/common/dm-sans.woff2'], ...(asset ? [['astro-asset',asset]] : []),
    ['index','/index.json'], ['index-en','/en/index.json'],
    ['catalogue','/api/catalogue.json?lang=zh'], ['catalogue-en','/api/catalogue.json?lang=en'],
    ['admin','/_emdash/admin/'], ['login','/_emdash/admin/login'],
    ['admin-products','/_emdash/admin/content/products'], ['admin-api','/_emdash/api/content/products'],
    ['session','/_emdash/api/auth/me'], ['setup','/_emdash/admin/setup'],
    ['setup-status','/_emdash/api/setup/status'], ['dev-login','/_emdash/api/auth/dev-bypass'],
    ['order','/catalog-order/?collection=products'], ['order-api','/api/catalog-order?collection=products'],
    ['media-list','/_emdash/api/media'], ['media',file], ['media-head',file,'HEAD'],
    ['media-range',file,'GET',true], ['image',image], ['image-head',image,'HEAD'],
    ['image-range',image,'GET',true], ['draft-preview','/products/?preview=1'],
    ['inquiry-preview','/api/inquiry/','POST'], ['inquiry-send','/api/inquiry-send/','POST'],
    ['setup-start','/_emdash/api/setup','POST'], ['setup-admin','/_emdash/api/setup/admin','POST'],
    ['setup-verify','/_emdash/api/setup/admin/verify','POST']
  ]
  const entries = routes.map(([label,path,method='GET',range=false]) => ({
    label, method, range, url:new URL(path, origin), version:false
  }))
  // No guessed version, Preview or alias names. Only specific version prefixes
  // already verified and approved for this Worker can be supplied by the runner.
  for (const [i,prefix] of versionPrefixes.entries()) {
    const host = prefix + '-' + new URL(origin).hostname
    for (const [label,path] of [['home','/'],['css','/mix/site.css']]) {
      entries.push({label:'version-'+(i+1)+'-'+label, method:'GET', range:false,
        url:new URL(path,'https://'+host), version:true})
    }
  }
  return entries
}

function classify({status,headers,hasBody}, entry, {team,aud}) {
  // Node's headersDistinct keeps repeated Location headers separate.
  const one = key => headers[key]?.length === 1 ? headers[key][0] : ''
  const edge = one('server') === 'cloudflare' && /^[0-9a-f]{16}-[A-Z]{3}$/i.test(one('cf-ray'))
  if (entry.version) {
    // A version must be OFF. Even a real Access challenge would be unexpected.
    // A 403/404 here is only a negative observation, never proof of disabled routing.
    return edge && [403,404].includes(status) && !headers.location && !headers['cf-mitigated']
      ? 'version-denial-only' : 'unexpected-version-response'
  }
  if (status !== 302) return status >= 200 && status < 300 ? 'unexpected-success' : 'unproven'
  if (!edge || headers['cf-mitigated'] || !/(?:^|,)\s*no-store\s*(?:,|$)/i.test(one('cache-control'))) return 'unproven-edge'
  const location = one('location')
  const expected = 'https://' + team + '/cdn-cgi/access/login/' + entry.url.hostname + '?'
  if (!location.startsWith(expected) || /[\s#,\\]/.test(location)) return 'unexpected-redirect'
  const query = new URL(location).searchParams
  const unique = key => query.getAll(key).length === 1 && query.get(key)
  if (unique('kid') !== aud || unique('redirect_url') !== entry.url.pathname + entry.url.search)
    return 'unexpected-app-or-return'
  if (hasBody !== false || headers['set-cookie']?.some(cookie => /^(?:__Host-chia-5|CF_Authorization)=/i.test(cookie)))
    return 'unexpected-content-or-session'
  return 'access-challenge'
}

// A test must supply its own transport. No implicit network fallback.
export async function checkIngress(input, exchange, {gateDiagnostics=false,strict=false}={}) {
  if (typeof exchange !== 'function') reject()
  const entries = plan(input)
  const rows = []
  let stopped = false, unresolved=false
  for (const entry of entries) {
    const {label,method,url,range} = entry
    if (stopped) {
      rows.push({label,method,verdict:'not-run'})
      continue
    }
    let status = null, verdict
    try {
      const reply = await exchange(url.href, {
        method, agent:false, rejectUnauthorized:true, signal:AbortSignal.timeout(8000),
        headers:{'User-Agent':'ChiaLin-Private-Ingress/6A', Accept:'text/html,*/*;q=0.8',
          'Cache-Control':'no-store', ...(range ? {Range:'bytes=0-0'} : {})}
      })
      if (!Number.isInteger(reply.status) || reply.status < 100 || reply.status > 599) reject()
      status = reply.status
      verdict = classify(reply,entry,input)
      if (gateDiagnostics && !entry.version && entry.label==='dev-login' && status===403 &&
          reply.confirmedBrandedBlock===true && reply.hasBody===true &&
          reply.headers.server?.[0]==='cloudflare' && /^[0-9a-f]{16}-[A-Z]{3}$/i.test(reply.headers['cf-ray']?.[0]) &&
          !reply.headers.location && !reply.headers['set-cookie']?.some(s=>/^(?:__Host-chia-5|CF_Authorization)=/i.test(s)))
        verdict='cloudflare-edge-block'
    } catch {
      verdict = 'request-or-format-error'
    }
    rows.push({label,method,status,verdict})
    stopped = verdict !== (entry.version ? 'version-denial-only' : 'access-challenge') && verdict!=='cloudflare-edge-block'
    // Empty gate only: diagnose later checks after a 403 without counting the 403 as success.
    if(gateDiagnostics&&!strict&&stopped&&status===403&&!entry.version){unresolved=true;stopped=false}
  }
  return {
    scope:'anonymous-http-only', target:input.origin.startsWith('https://chia-lin-trial-p6adr.') ? 'dr' : 'trial',
    media:input.media ? 'specified' : 'synthetic-path', astroAsset:!!input.asset,
    versionSamples:input.versionPrefixes?.length ?? 0,
    accessChallenges:rows.filter(row => row.verdict === 'access-challenge').length,
    requiredChallenges:entries.filter(entry => !entry.version).length,
    ...(gateDiagnostics?{edgeBlocks:rows.filter(r=>r.verdict==='cloudflare-edge-block').length}:{}),
    stopped:stopped||unresolved, controlPlaneVerified:false, rows
  }
}

// node:https neither follows redirects nor maintains cookies. End every request
// without a body, an Origin or any authorization or setup header.
function anonymousRequest(url, options) {
  return new Promise((resolve,rejectRequest) => {
    const req = request(url,options,res => {
      const finish = hasBody => resolve({status:res.statusCode, headers:res.headersDistinct, hasBody})
      res.once('error',rejectRequest)
      res.once('end',() => finish(false))
      res.once('data',() => { finish(true); res.destroy() })
    })
    req.once('error',rejectRequest)
    req.end()
  })
}

if (import.meta.main) {
  try {
    if (process.argv.length !== 3 || process.argv[2] !== '--authorized-anonymous' || process.stdin.isTTY) reject()
    let data = ''
    for await (const chunk of process.stdin) {
      if (data.length + chunk.length > 4096) reject()
      data += chunk.toString('utf8')
    }
    const result = await checkIngress(JSON.parse(data),anonymousRequest)
    console.log(JSON.stringify(result))
    if (result.stopped) process.exitCode = 1
  } catch {
    console.error('No ingress result. Explicit authorization and validated input required.')
    process.exitCode = 2
  }
}
