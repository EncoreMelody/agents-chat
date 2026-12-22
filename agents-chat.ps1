# agents-chat 的總開關。全域指令 chatroom 和桌面捷徑「啟動群聊」都呼叫這支。
param([string]$Do = 'start', [string]$What = '', [switch]$Hold)
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ver = ([IO.File]::ReadAllText("$PSScriptRoot\package.json") | ConvertFrom-Json).version
$help = @"
agents-chat v$ver  代理群聊派工

  chatroom            啟動，並打開網頁（已經在執行就只打開網頁）
  chatroom restart    重開橋接器，代理不會被關
  chatroom stop       關掉群聊，代理留著
  chatroom stop all   群聊和代理一起關
  chatroom version    看版本
"@
$code = 0
try {
  switch ($Do) {
    'start'   { & "$PSScriptRoot\start.ps1" }
    'restart' { & "$PSScriptRoot\start.ps1" -Restart -NoBrowser }
    'stop'    { if ($What -eq 'all') { & "$PSScriptRoot\stop.ps1" -Agents } elseif ($What) { throw "看不懂「stop $What」，要連代理一起關請打 chatroom stop all" } else { & "$PSScriptRoot\stop.ps1" } }
    { $_ -in 'version', '-v', '--version' } { Write-Host $ver }
    { $_ -in 'help', '-h', '--help', '/?' } { Write-Host $help }
    default   { Write-Host "看不懂「$Do」`n"; Write-Host $help; $code = 2 }
  }
} catch {
  Write-Host "沒有成功：$($_.Exception.Message)" -ForegroundColor Red
  $code = 1
}
# 從桌面捷徑開的視窗：失敗時留著，才看得到原因
if ($Hold -and $code) { [void](Read-Host '按 Enter 關閉') }
exit $code
