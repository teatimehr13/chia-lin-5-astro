// 本機開發用途。僅對固定的 loopback 來源呼叫 EmDash 官方開發模式入口。
export const origin = 'http://localhost:4799'
export async function session({ setup = false, origin = "http://localhost:4799" } = {}) {
  if(!/^http:\/\/localhost:4[67][0-9]{2}$/.test(origin)||/:(4601|4616|4699)$/.test(origin))throw Error('Isolated local development servers only')
  const jar = new Map()
  const trace = []
  async function request(path, method = 'GET', data) {
    if (!path.startsWith('/') || path.includes('..') || path.startsWith('//')) throw Error('Unexpected path')
    const form = data instanceof FormData
    const headers = {origin, 'X-EmDash-Request': '1', accept: 'application/json', cookie: [...jar.values()].join('; ')}
    if (data !== undefined && !form) headers['content-type'] = 'application/json'
    const t = performance.now()
    const r = await fetch(origin + '/_emdash/api' + path, {
      method, redirect: 'manual', headers, body: form ? data : JSON.stringify(data)
    })
    const cookies = r.headers.getSetCookie().map(x=>x.split(';')[0])
    for (const value of cookies) jar.set(value.split('=')[0], value)
    const output = await r.text()
    trace.push({method,path:path.split('?')[0],status:r.status,ms:Math.round(performance.now()-t)})
    let json
    try { json = JSON.parse(output) } catch { throw Error(method+' '+path+' '+r.status+' non-JSON') }
    if (!r.ok || !json.success) {
      const e = Error(method+' '+path+' '+r.status+' '+JSON.stringify(json.error).slice(0,450))
      e.status = r.status
      throw e
    }
    return json.data
  }
  if (setup && (await request('/setup/status')).needsSetup) {
    await request('/setup/dev-bypass?content=1','POST',{})
  }
  await request('/auth/dev-bypass','POST',{})
  return Object.assign(request, {trace})
}
export const base = '/content/products'
