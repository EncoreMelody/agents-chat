# Opens Herdr if it is not open, starts the bridge in a Herdr terminal named "agents-chat", opens the page.
#   .\start.ps1             start (whatever is already running is left alone)
#   .\start.ps1 -Restart    restart the bridge; the agents keep running
#   .\start.ps1 -NoBrowser  do not open the page
param([switch]$Restart, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8  # hc prints UTF-8; Big5 decoding breaks its JSON
$hc = "$env:LOCALAPPDATA\Programs\herdr-core\hc.exe"
$app = "$env:LOCALAPPDATA\Programs\herdr-app\herdr-app.exe"
$url = 'http://127.0.0.1:18990/'

# "Not running" is a normal answer here, so what they print about it is not shown.
function Test-Core { $ErrorActionPreference = 'SilentlyContinue'; try { [bool](& $hc server status 2>$null | ConvertFrom-Json).pid } catch { $false } }
function Get-Window { $ErrorActionPreference = 'SilentlyContinue'; try { & $app ls 2>$null | ConvertFrom-Json } catch { $null } }
function Test-Window { $null -ne (Get-Window).spaces }
function Test-Spaces { @((Get-Window).spaces).Count -gt 0 }
function Test-Page { try { (Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { $false } }
function Wait-For($test, $seconds) { foreach ($i in 1..($seconds * 2)) { if (& $test) { return $true }; Start-Sleep -Milliseconds 500 }; return $false }
function Get-Bridge { (& $hc ls | ConvertFrom-Json).terminals | Where-Object { $_.name -eq 'agents-chat' -and $_.state -eq 'live' -and $_.address -notlike '*/*' } }
function Remove-Bridge($t) { & $hc kill $t.address | Out-Null; & $hc rm $t.address | Out-Null }

if (-not (Test-Path "$PSScriptRoot\web\dist\index.html")) { throw 'web\dist is missing: run "npm run build" first' }
if (-not (Test-Path $hc)) { throw "Herdr is not installed: $hc" }

# 1. The core. Any plain command starts a stopped one with the login environment (herdr-core 0.1.23).
#    Never "hc server start": that one hands the variables of this shell to every terminal.
if (-not (Test-Core)) {
  Write-Host 'starting the Herdr core...'
  & $hc ls | Out-Null
  if (-not (Wait-For ${function:Test-Core} 15)) { throw 'the Herdr core did not start; open Herdr from the Start menu and try again' }
}

# 2. The window. Terminals started while it is closed never show up in it.
if ((Test-Path $app) -and -not (Test-Window)) {
  Write-Host 'opening Herdr...'
  # Through Explorer, so it does not get the variables of an IDE or an agent that called this script.
  Start-Process explorer.exe -ArgumentList "`"$app`""
  if (Wait-For ${function:Test-Window} 30) { [void](Wait-For ${function:Test-Spaces} 5) }  # it reads its saved spaces first
  else { Write-Host 'the Herdr window did not answer; going on without it' }
}

# 3. The bridge. After a reboot Herdr brings the tab back with an empty shell in it: not the bridge.
$old = Get-Bridge
if ($old) {
  $program = (& $hc get $old.address | ConvertFrom-Json).argv[0]
  if ($Restart -or $program -match '(pwsh|powershell)(\.exe)?$') { Remove-Bridge $old; $old = $null }
}
if (-not $old) {
  # Without this label the terminal runs, but the Herdr window does not list it.
  $space = "$(node "$PSScriptRoot\server\space.mjs")".Trim()
  $label = if ($space) { @('--label', "herdr.space=$space") } else { @() }
  & $hc run --bg --no-parent --name agents-chat @label --cwd $PSScriptRoot -- node server/index.mjs | Out-Null
}
if (-not (Wait-For ${function:Test-Page} 15)) { & $hc read agents-chat; throw 'the bridge did not answer, see its output above' }
Write-Host "agents-chat: $url"
# browser.local.txt (optional, this PC only): one line, the browser that shows the page. %VARIABLES% and * are
# allowed, and the highest version wins. No file, or nothing found: the default browser.
if (-not $NoBrowser) {
  $exe = $null
  if (Test-Path "$PSScriptRoot\browser.local.txt") {
    $want = [Environment]::ExpandEnvironmentVariables("$(Get-Content "$PSScriptRoot\browser.local.txt" -TotalCount 1 -Encoding UTF8)".Trim())
    if ($want) { $exe = Get-Item $want -ErrorAction SilentlyContinue | Sort-Object { [regex]::Replace($_.FullName, '\d+', { $args[0].Value.PadLeft(8, '0') }) } | Select-Object -Last 1 }
    if (-not $exe) { Write-Host "browser.local.txt: nothing found at '$want', using the default browser" }
  }
  if ($exe) { Start-Process $exe.FullName -ArgumentList '--no-first-run', '--no-default-browser-check', '--enable-automation', '--disable-infobars', "--app=$url" } else { Start-Process $url }
}
