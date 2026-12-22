# Stops the bridge.  -Agents also closes the agent terminals it opened (chat-*).
param([switch]$Agents)
[Console]::OutputEncoding = [Text.Encoding]::UTF8  # hc prints UTF-8; Big5 decoding breaks its JSON
$hc = "$env:LOCALAPPDATA\Programs\herdr-core\hc.exe"
# the agents of config.mjs, so a new one is closed too
$agentNames = @(if ($Agents) { node "$PSScriptRoot\tools\members.mjs" })
$names = ((& $hc ls | ConvertFrom-Json).terminals | Where-Object { $_.address -notlike '*/*' }).name
$mine = @($names | Where-Object { $_ -eq 'agents-chat' -or ($Agents -and $_ -in $agentNames) })
foreach ($n in $mine) { & $hc kill $n | Out-Null; & $hc rm $n | Out-Null; Write-Host "stopped $n" }
if (-not $mine) { Write-Host 'nothing to stop' }
