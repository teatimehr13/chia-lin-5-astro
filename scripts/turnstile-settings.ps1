param([Parameter(Mandatory=$true)][ValidatePattern('^[0-9a-f]{32}$')][string]$Account)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing,System.Security
[System.Windows.Forms.Application]::EnableVisualStyles()
$hostName='chia-lin-trial-p6a.henry-web-studio.workers.dev'
$folder=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'HenryWebStudio\chia-lin-5-astro'
$file=Join-Path $folder 'turnstile-v1.bin'
$form=New-Object System.Windows.Forms.Form
$form.Text='嘉林藥品 | Turnstile | Henry Web Studio'
$form.Font=New-Object System.Drawing.Font('Microsoft JhengHei UI',10)
$form.ClientSize=New-Object System.Drawing.Size(518,400)
$form.StartPosition='CenterScreen'
$form.FormBorderStyle='FixedDialog'
$form.MaximizeBox=$false
$form.AutoScroll=$true
function New-ChiaField($type,$y,$caption) {
  $c=New-Object ('System.Windows.Forms.'+$type)
  $c.SetBounds(16,$y,484,31)
  $c.Text=$caption
  $form.Controls.Add($c)
  return $c
}
$link=New-ChiaField Button 12 'Henry Web Studio | Cloudflare Turnstile'
$link.Add_Click({Start-Process -FilePath "https://dash.cloudflare.com/$Account/turnstile"})
$null=New-ChiaField Label 54 'Add widget   /   chia-lin-trial-p6a   /   Rest of World'
$hostnameBox=New-ChiaField TextBox 82 $hostName
$hostnameBox.ReadOnly=$true
$null=New-ChiaField Label 121 'Managed    /    Pre-clearance  No'
$null=New-ChiaField Label 154 'Site key'
$site=New-ChiaField TextBox 181 ''
$null=New-ChiaField Label 218 'Secret key'
$secret=New-ChiaField TextBox 244 ''
$site.UseSystemPasswordChar=$true
$secret.UseSystemPasswordChar=$true
$status=New-ChiaField Label 289 '僅限嘉林測試站，儲存至目前 Windows 帳戶。'
$save=New-ChiaField Button 335 '儲存 Turnstile 設定'
$save.Height=42
$state=@{saved=$false}
$save.Add_Click({
  $s=$site.Text.Trim()
  $k=$secret.Text.Trim()
  if($s -cnotmatch '^[A-Za-z0-9_-]{16,64}$' -or $k -cnotmatch '^[A-Za-z0-9_-]{28,128}$' -or $s -ceq $k -or $s -match '^[1-3]x0{10}' -or $k -match '^[1-3]x0{10}'){
    $status.Text='請確認兩欄分別為 Site key 和 Secret key。';return
  }
  if((Test-Path -LiteralPath $file) -and [System.Windows.Forms.MessageBox]::Show('更新已儲存的嘉林 Turnstile 設定？','嘉林','YesNo','Question','Button2') -ne 'Yes'){return}
  $bytes=$null
  try {
    $bytes=[Text.Encoding]::UTF8.GetBytes((ConvertTo-Json @{site=$s;secret=$k;hostname=$hostName} -Compress))
    $cipher=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    [IO.Directory]::CreateDirectory($folder)|Out-Null
    $tmp=Join-Path $folder ([Guid]::NewGuid().ToString('N')+'.bin')
    [IO.File]::WriteAllBytes($tmp,$cipher)
    if(Test-Path -LiteralPath $file){[IO.File]::Replace($tmp,$file,$null)}else{[IO.File]::Move($tmp,$file)}
    $state.saved=$true
    $form.Close()
  } catch {$status.Text='無法儲存，請確認本機權限。'} finally {if($bytes){[Array]::Clear($bytes,0,$bytes.Length)}}
})
$form.Add_Shown({$form.Activate();$site.Focus()|Out-Null})
try {$null=$form.ShowDialog()} finally {$form.Dispose()}
if($state.saved){'saved'}else{'cancelled'}
