# Opens the chat page in a clean browser window of its own: no address bar, no extensions, no sync.
#   .\browser.ps1 -Url http://127.0.0.1:18990/
# It is your normal Chrome (or Edge) with a separate profile, so it gets its security updates, and a login
# you make in it stays there. Your everyday Chrome is not touched.
param([Parameter(Mandatory)][string]$Url)
$ErrorActionPreference = 'Stop'
$port = 18991                                    # the bridge talks to this browser here (this PC only). Same as PAGE.port in config.mjs
$profileDir = "$env:LOCALAPPDATA\agents-chat\browser" # delete this folder to start clean again (close the window first)

# Is it open already? Then bring that window to the front instead of opening a second one.
try {
  $open = @(Invoke-RestMethod "http://127.0.0.1:$port/json/list" -TimeoutSec 2) | ForEach-Object { $_ } | Where-Object { $_.type -eq 'page' -and "$($_.url)".StartsWith($Url) } | Select-Object -First 1
  if ($open) { [void](Invoke-WebRequest "http://127.0.0.1:$port/json/activate/$($open.id)" -UseBasicParsing -TimeoutSec 2); return }
} catch { }

# browser.local.txt (optional, this PC only): one line, another Chrome-like browser. %VARIABLES% and * are allowed,
# and the highest version wins.
$exe = $null
$file = "$PSScriptRoot\browser.local.txt"
if (Test-Path $file) {
  $want = [Environment]::ExpandEnvironmentVariables("$(Get-Content $file -TotalCount 1 -Encoding UTF8)".Trim())
  if ($want) { $exe = (Get-Item $want -ErrorAction SilentlyContinue | Sort-Object { [regex]::Replace($_.FullName, '\d+', { $args[0].Value.PadLeft(8, '0') }) } | Select-Object -Last 1).FullName }
  if (-not $exe) { Write-Host "browser.local.txt: nothing found at '$want', using Chrome or Edge" }
}
if (-not $exe) {
  $exe = foreach ($p in 'Google\Chrome\Application\chrome.exe', 'Microsoft\Edge\Application\msedge.exe') {
    foreach ($root in $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA) { if ($root -and (Test-Path "$root\$p")) { "$root\$p" } }
  }
  $exe = $exe | Select-Object -First 1
}
if (-not $exe) { Start-Process $Url; return }     # neither is here: whatever opens web pages on this PC

$options = "--user-data-dir=`"$profileDir`"", "--remote-debugging-port=$port", '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', "--app=$Url"
# The test browser of Playwright complains about missing keys in a bar on top, unless it is told that it is a robot.
if ($exe -match 'ms-playwright') { $options += '--enable-automation', '--disable-infobars' }
Start-Process $exe -ArgumentList $options
