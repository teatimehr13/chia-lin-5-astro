import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {address,verifyURL} from '../src/inquiry/notify.ts'

// Only the saved settings for this project, in the current Windows account.
// The child process has no user input, profile, arbitrary file path or console.
function readSettings(turnstile) {
  const ps=join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
  const script=String.raw`
    $ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Security
    $p=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'HenryWebStudio/chia-lin-5-astro/${turnstile?'turnstile':'delivery'}-v1.bin'
    $b=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($p),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    try {[Console]::OpenStandardOutput().Write($b,0,$b.Length)} finally {[Array]::Clear($b,0,$b.Length)}
  `
  const r=spawnSync(ps,['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:12000,stdio:['ignore','pipe','ignore']})
  try {
    if(r.status!==0)throw Error()
    return JSON.parse(r.stdout.toString('utf8'))
  } catch {throw Error('Missing or invalid saved settings')}
  finally {r.stdout?.fill(0)}
}
function savedTurnstile(){
  const v=readSettings(true)
  if(v.hostname!=='chia-lin-trial-p6a.henry-web-studio.workers.dev'||
    !/^[A-Za-z0-9_-]{16,64}$/.test(v.site)||!/^[A-Za-z0-9_-]{28,128}$/.test(v.secret)||
    v.site===v.secret||[v.site,v.secret].some(s=>/^[1-3]x0{10}/.test(s)))throw Error('Invalid widget settings')
  return {TURNSTILE_SITE_KEY:v.site,TURNSTILE_SECRET:v.secret}
}
// A rejected dummy response checks for configuration errors, never a successful challenge.
export async function checkedTurnstile(){
  const values=savedTurnstile()
  const result=await fetch(verifyURL,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
    body:new URLSearchParams({secret:values.TURNSTILE_SECRET,response:'invalid-configuration-probe'})})
  if(!result.ok)throw Error('Turnstile unavailable')
  const reply=await result.json(),errors=reply['error-codes']
  if(reply.success!==false||!Array.isArray(errors)||errors.length!==1||errors[0]!=='invalid-input-response')
    throw Error('Widget configuration needs review')
  return values
}
export function savedDelivery() {
  try {
    const v=readSettings(false)
    if(Object.keys(v).sort().join()!=='BREVO_API_KEY,INQUIRY_FROM,INQUIRY_TO,LINE_CHANNEL_ACCESS_TOKEN,LINE_TO'||
       !address(v.INQUIRY_FROM)||!address(v.INQUIRY_TO)||!/^U[0-9a-f]{32}$/.test(v.LINE_TO)||
       !/^\S{20,}$/.test(v.BREVO_API_KEY)||!/^\S{32,}$/.test(v.LINE_CHANNEL_ACCESS_TOKEN))throw Error()
    return v
  } catch {throw Error('Missing or invalid saved delivery settings')}
}
