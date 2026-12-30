$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$form = New-Object System.Windows.Forms.Form
$form.Text = '嘉林藥品｜儲存網站通知設定'
$form.Font = New-Object System.Drawing.Font('Microsoft JhengHei UI',10)
$form.ClientSize = New-Object System.Drawing.Size(600,555)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.TopMost = $true
$form.AutoScroll = $true
$state = @{result='cancelled'}
function New-NoticeControl($type,$x,$y,$w,$h,$caption){
  $c = New-Object ('System.Windows.Forms.'+$type)
  $c.Location = New-Object System.Drawing.Point($x,$y)
  $c.Size = New-Object System.Drawing.Size($w,$h)
  $c.Text = $caption
  $form.Controls.Add($c)
  return $c
}
function New-NoticeField($y,$label,$hide){
  $null = New-NoticeControl Label 22 $y 540 23 $label
  $box = New-NoticeControl TextBox 22 ($y+25) 540 29 ''
  $box.UseSystemPasswordChar = $hide
  $box.AccessibleName = $label
  return $box
}
$null = New-NoticeControl Label 22 14 552 47 '只需儲存一次。限嘉林專案及 Henry Web Studio 的 Cloudflare Worker 使用。儲存不會發出通知。'
$key = New-NoticeField 66 'Brevo API Key（非 SMTP 密碼）' $true
$from = New-NoticeField 132 'Brevo 已驗證的寄件 Email' $false
$email = New-NoticeField 198 '收件 Email（僅限本人）' $false
$token = New-NoticeField 264 '嘉林 LINE Messaging API · Channel access token' $true
$user = New-NoticeField 330 '同一頻道 Basic settings → Your user ID（僅限本人）' $true
Add-Type -AssemblyName System.Security
$folder=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'HenryWebStudio\chia-lin-5-astro'
$file=Join-Path $folder 'delivery-v1.bin'
$exists=Test-Path -LiteralPath $file
$status = New-NoticeControl Label 22 405 555 58 '本機 Windows 帳戶保存，供嘉林專用 Worker 設定 Secrets。'
$cancel = New-NoticeControl Button 22 480 115 42 '取消'
$save = New-NoticeControl Button 300 480 260 42 '儲存嘉林通知設定'
if($exists) {
  $status.Text='已儲存。無需重填，關閉即可。僅在更換金鑰或收件人時更新。'
  $save.Text='更新設定'
}
$cancel.Add_Click({$form.Close()})
$save.Add_Click({
  if ($key.Text.Trim() -notmatch '^\S{20,}$') {$status.Text='請確認 Brevo API Key。';return}
  foreach ($box in @($from,$email)) {
    if ($box.Text.Trim() -notmatch '^[a-zA-Z0-9_+%.-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$') {$status.Text='請確認寄件及收件信箱。';return}
  }
  if ($token.Text.Trim() -notmatch '^\S{32,}$') {$status.Text='請確認 LINE Channel access token。';return}
  if ($user.Text.Trim() -cnotmatch '^U[0-9a-f]{32}$') {$status.Text='請使用 U 開頭的本人 User ID，不接受群組。';return}
  if($exists -and [System.Windows.Forms.MessageBox]::Show($form,'確定更新嘉林的通知設定？','嘉林藥品','YesNo','Question','Button2') -ne 'Yes'){return}
  $bytes=$null
  try {
    $v=@{BREVO_API_KEY=$key.Text.Trim();INQUIRY_FROM=$from.Text.Trim();INQUIRY_TO=$email.Text.Trim();LINE_CHANNEL_ACCESS_TOKEN=$token.Text.Trim();LINE_TO=$user.Text.Trim()}
    $bytes=[Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $v -Compress))
    $v.Clear()
    $cipher=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    [IO.Directory]::CreateDirectory($folder) | Out-Null
    $tmp=Join-Path $folder ([Guid]::NewGuid().ToString('N')+'.bin')
    [IO.File]::WriteAllBytes($tmp,$cipher)
    if($exists){[IO.File]::Replace($tmp,$file,$null)}else{[IO.File]::Move($tmp,$file)}
    $state.result='saved'
    $save.Enabled=$false
    foreach($f in @($key,$from,$email,$token,$user)){$f.Clear();$f.ClearUndo();$f.Enabled=$false}
    $status.Text='嘉林設定已儲存。可以關閉視窗，之後不必再填。'
    $cancel.Text='關閉'
    $form.TopMost=$false
  }catch{$status.Text='未儲存，請確認本機 Windows 權限。'}finally{if($bytes){[Array]::Clear($bytes,0,$bytes.Length)}}
})
$form.Add_Shown({$form.Activate();$key.Focus() | Out-Null})
try { $null=$form.ShowDialog() } finally { $form.Dispose() }
Write-Output $state.result
