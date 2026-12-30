// Local credentials exist only in temporary Chrome profiles and this private
// four-lab DB. Record outcomes, never a credential, token, address or session.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFileSync, mkdirSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { localBrowser } from './browser.mjs'
import { startFour } from './four-lab.mjs'
import { astro, digest } from './runtime.mjs'

const port = 4660
const origin = 'http://localhost:' + port
const report = { start: new Date(), port, node: process.version, complete: false, events: [] }
const { project, server, api } = await startFour('login', port)
report.copy = project.id
const output = 'evidence/4d/security-login-' + project.id + '.json'
mkdirSync('evidence/4d', { recursive: true })
const save = () => writeFileSync(output, JSON.stringify(report, null, 2) + '\n')
const note = (label, result) => {
  report.events.push({ label, result })
  console.log(label, result)
  save()
}
const browsers = []
let preview, devEnded = false

async function checkMode(phase) {
  const r = await fetch(origin + '/_emdash/api/auth/mode', { redirect: 'error' })
  assert.equal(r.status, 200)
  const { data: { authMode, signupEnabled, providers } } = await r.json()
  note(phase + ' auth', { authMode, signupEnabled, providers: providers.length })
  assert.equal(authMode, 'passkey')
  assert.equal(signupEnabled, false)
  assert.equal(providers.length, 0)
}

async function register(role) {
  const { browser, page, context } = await localBrowser(origin)
  browsers.push(browser)
  report.chrome = browser.version()
  await page.goto('/robots.txt')
  assert.equal(new URL(page.url()).origin, origin)
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport: 'internal', hasResidentKey: true,
    hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true
  } })
  const call = async (path, method = 'GET', data, expected = 200) => {
    const response = await context.request.fetch(origin + '/_emdash/api' + path, {
      method, data, maxRedirects: 0, headers: { origin, 'X-EmDash-Request': '1' }
    })
    const body = await response.json().catch(() => ({}))
    const status = response.status()
    const label = (devEnded ? 'preview ' : 'dev ') + role + ' ' + method + ' ' +
      path.replace(/\/users\/[^/]+/, '/users/:id')
    note(label, { status, code: body.error?.code })
    assert.ok([expected].flat().includes(status), label)
    if (status === 200) assert.ok(body.success)
    return body.data
  }
  const email = 'local-' + randomUUID() + '@example.invalid'
  const name = '本機測試 ' + role
  const invite = await api('/auth/invite', 'POST', { role, email })
  const mail = (await api('/dev/emails')).items.find(x => x.message.to === email)?.message
  const href = invite.inviteUrl || mail?.text.match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+\/[^\s<>"]*token=[a-zA-Z0-9._-]+/)?.[0]
  assert.ok(href && ['localhost','127.0.0.1'].includes(new URL(href).hostname))
  const token = new URL(href).searchParams.get('token')
  assert.ok(token)
  const registration = await call('/auth/invite/register-options', 'POST', { token, name })
  const credential = await page.evaluate(async options => (await navigator.credentials.create({
    publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options)
  })).toJSON(), registration.options)
  const { user } = await call('/auth/invite/complete', 'POST', { token, name, credential })
  assert.ok(user.id && user.role === role)
  const logout = async () => {
    await call('/auth/logout', 'POST', {})
    await call('/auth/me', 'GET', undefined, 401)
  }
  const login = async () => {
    const { options } = await call('/auth/passkey/options', 'POST', {})
    const credential = await page.evaluate(async opts => (await navigator.credentials.get({
      publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(opts)
    })).toJSON(), options)
    await call('/auth/passkey/verify', 'POST', { credential })
    const me = await call('/auth/me')
    assert.ok(me.id === user.id && me.role === role)
  }
  await logout()
  return { call, login, logout, id: user.id, page }
}

try {
  await checkMode('dev')
  assert.equal((await api('/auth/me')).role, 50)
  assert.ok(Array.isArray((await api('/dev/emails')).items))
  note('dev local shortcuts in disposable copy', { admin: true, inbox: true })
  const admin = await register(50)
  const editor = await register(40)
  await admin.login()
  await admin.logout()
  await editor.login()
  await editor.logout()
  await server.close()
  devEnded = true
  report.devFlags = server.flags()
  await wait(1800)
  report.build = await astro(project, 'build')
  preview = await astro(project, 'preview', port)
  await checkMode('preview')
  const paths = [
    ['auth/dev-bypass', 'GET'], ['auth/dev-bypass', 'POST'],
    ['setup/dev-bypass', 'GET'], ['setup/dev-bypass', 'POST'], ['dev/emails', 'GET']
  ]
  for (const [path, method] of paths) {
    const r = await fetch(origin + '/_emdash/api/' + path, { method, redirect: 'manual',
      headers: { origin, 'X-EmDash-Request': '1' } })
    note('preview anonymous ' + method + ' ' + path, r.status)
    assert.ok([401,403,404,405].includes(r.status))
    await r.body?.cancel()
  }
  // Same private store and host, including the original dev session.
  const carried = await api('/auth/me').then(() => 200, e => e.status)
  note('preview former dev session', carried)
  if (carried === 200) await api('/auth/logout', 'POST', {})
  await admin.login()
  await editor.login()
  const path = '/content/news/article-2512'
  const before = await admin.call(path)
  const preserved = await admin.call('/content/news/article-2729')
  const change = { _rev: before._rev, data: { title_zh: '本機權限預覽' } }
  await editor.call(path, 'PUT', change)
  const draft = await admin.call(path)
  assert.equal(draft.item.data.title_zh, change.data.title_zh)
  assert.equal(draft.item.liveRevisionId, before.item.liveRevisionId)
  assert.ok(draft.item.draftRevisionId)
  await editor.call(path + '/publish', 'POST', { _rev: draft._rev }, [403,422])
  assert.equal((await admin.call(path))._rev === draft._rev, true)
  const userPath = '/admin/users/' + editor.id
  await admin.call(userPath, 'PUT', { role: 10 })
  assert.equal((await editor.call('/auth/me')).role, 10)
  const denied = { _rev: draft._rev, data: { title_zh: '不得寫入' } }
  await editor.call(path, 'PUT', denied, 403)
  assert.equal((await admin.call(path))._rev === draft._rev, true)
  await admin.call(userPath + '/disable', 'POST', {})
  await editor.call(path, 'PUT', denied, [401,403])
  await editor.call('/auth/me', 'GET', undefined, [401,403])
  assert.equal((await admin.call(path))._rev === draft._rev, true)
  await admin.call(path + '/discard-draft', 'POST', { _rev: draft._rev })
  const after = await admin.call(path)
  assert.equal(after.item.liveRevisionId, before.item.liveRevisionId)
  assert.equal(after.item.draftRevisionId, null)
  assert.equal((await admin.call('/content/news/article-2729'))._rev === preserved._rev, true)
  note('demotion and disable on active session, readback', { unchanged: true, existingDraftPreserved: true })
  await admin.logout()
  await admin.call(path, 'PUT', denied, 401)
  assert.equal(digest(project.dir), report.build)
  assert.ok([401,403].includes(carried), 'development session must be refused')
  report.complete = true
} finally {
  for (const browser of browsers) await browser.close()
  if (!devEnded) await server.close()
  if (preview) {
    await preview.close()
    report.previewFlags = preview.flags()
  }
  report.end = new Date()
  save()
  console.log(output)
}
