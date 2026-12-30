import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {address} from '../src/inquiry/notify.ts'

// Only the saved settings for this project, in the current Windows account.
// The child process has no user input, profile, arbitrary file path or console.
export function savedDelivery() {
  const ps=join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
  const script=String.raw`
    $ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Security
    $p=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'HenryWebStudio\chia-lin-5-astro\delivery-v1.bin'
    $b=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($p),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    try {[Console]::OpenStandardOutput().Write($b,0,$b.Length)} finally {[Array]::Clear($b,0,$b.Length)}
  `
  const r=spawnSync(ps,['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:12000,stdio:['ignore','pipe','ignore']})
  try {
    if(r.status!==0)throw Error()
    const v=JSON.parse(r.stdout.toString('utf8'))
    if(Object.keys(v).sort().join()!=='BREVO_API_KEY,INQUIRY_FROM,INQUIRY_TO,LINE_CHANNEL_ACCESS_TOKEN,LINE_TO'||
       !address(v.INQUIRY_FROM)||!address(v.INQUIRY_TO)||!/^U[0-9a-f]{32}$/.test(v.LINE_TO)||
       !/^\S{20,}$/.test(v.BREVO_API_KEY)||!/^\S{32,}$/.test(v.LINE_CHANNEL_ACCESS_TOKEN))throw Error()
    return v
  } catch {throw Error('Missing or invalid saved delivery settings')}
  finally {r.stdout?.fill(0)}
}
