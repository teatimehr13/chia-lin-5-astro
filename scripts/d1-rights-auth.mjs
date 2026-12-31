// Dev mail sink, local virtual authenticator. Never record an invite link,
// token, credential, cookie or other sign-in material.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { localBrowser } from './browser.mjs'

export async function editorSession(origin, api) {
  assert.match(origin, /^http:\/\/localhost:466[0-3]$/)
  const { browser, context, page } = await localBrowser(origin)
  try {
    await page.goto('/robots.txt')
    assert.equal(new URL(page.url()).origin, origin)
    const cdp = await context.newCDPSession(page)
    await cdp.send('WebAuthn.enable')
    await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
      protocol: 'ctap2', transport: 'internal', hasResidentKey: true,
      hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true
    } })
    const request = async (path, method='GET', data) => {
      assert.match(path, /^\/(?:content|auth)\//)
      const r = await context.request.fetch(origin + '/_emdash/api' + path, {
        method, data, maxRedirects: 0, headers: { origin, 'X-EmDash-Request': '1' }
      })
      const json = await r.json()
      return { status:r.status(), code:json.error?.code, data:json.data }
    }
    const auth = async (path, body) => {
      const r = await request('/auth/' + path, body ? 'POST' : 'GET', body)
      assert.ok(r.status < 300, 'Editor auth failed ' + r.status)
      return r.data
    }
    const email = 'lab-' + randomUUID() + '@example.invalid'
    const name = '編輯員測試'
    await api('/dev/emails')
    const invite = await api('/auth/invite', 'POST', { role:40, email })
    const mail = (await api('/dev/emails')).items.find(x => x.message.to === email)?.message
    const url = new URL(invite.inviteUrl || mail?.text.match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+\/[^\s<>"]*token=[a-zA-Z0-9._-]+/)?.[0])
    assert.ok(['127.0.0.1','localhost'].includes(url.hostname))
    const token = url.searchParams.get('token')
    assert.ok(token)
    const registration = await auth('invite/register-options', { token, name })
    const credential = await page.evaluate(async options => (await navigator.credentials.create({
      publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(options)
    })).toJSON(), registration.options)
    const { user } = await auth('invite/complete', { token, name, credential })
    const who = await auth('me')
    assert.ok(who.id === user.id && who.role === 40)
    return { page, request, close:async () => {
      try { await auth('logout', {}) } finally { await browser.close() }
    } }
  } catch (error) { await browser.close(); throw error }
}

export function actorRequests(origin, api, editor) {
  assert.match(origin, /^http:\/\/localhost:466[0-3]$/)
  return {
    editor:editor.request,
    admin:async (path, method, body) => {
      try {
        const data = await api(path,method,body)
        return { status:api.trace.at(-1).status, data }
      } catch (error) {
        if (!error.status) throw error
        return { status:error.status, code:error.message.match(/"code":"(\w+)"/)?.[1] }
      }
    },
    anonymous:async (path, method, body) => {
      const r = await fetch(origin + '/_emdash/api' + path, {
        method, redirect:'error', headers:{ origin, 'X-EmDash-Request':'1', 'Content-Type':'application/json' },
        body:JSON.stringify(body)
      })
      const json = await r.json()
      return { status:r.status, code:json.error?.code, data:json.data }
    }
  }
}
