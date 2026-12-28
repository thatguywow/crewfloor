# One-step install (or -Uninstall). Copies Crewfloor to a stable folder, so this download can be deleted.
param(
  [switch]$Uninstall,
  [switch]$NoLaunch,
  [switch]$StartAtLogin,
  [switch]$NoStartup
)
$ErrorActionPreference = 'Stop'
$to = Join-Path $env:LOCALAPPDATA 'AgentOffice'
$startup = [Environment]::GetFolderPath('Startup')
$legacyLink = Join-Path $startup 'Agent Office.lnk'
$link = Join-Path $startup 'Crewfloor.lnk'
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Crewfloor.lnk'
if ($NoStartup -and $StartAtLogin) { throw 'Choose one startup option.' }
$shell = New-Object -ComObject WScript.Shell

# Stop only this installation or its workspace preview.
$servers = @((Join-Path $to 'office.ps1'), (Join-Path $PSScriptRoot 'office.ps1'))
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
  Where-Object {
    $_.ProcessId -ne $PID -and $_.CommandLine -match '(?i)-File\s+"([^"]+)"' -and $servers -contains $matches[1]
  } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

function Remove-OfficeLink($file) {
  if (Test-Path -LiteralPath $file) {
    $old=$shell.CreateShortcut($file)
    if ($old.Arguments.Contains((Join-Path $to 'office.ps1'))) { Remove-Item -LiteralPath $file }
  }
}
if ($Uninstall) {
  Remove-OfficeLink $legacyLink
  Remove-OfficeLink $link
  Remove-OfficeLink $menu
  if (Test-Path (Join-Path $to 'install-hooks.ps1')) {
    & (Join-Path $to 'install-hooks.ps1') -Remove
  }
  if (Test-Path $to) {
    Remove-Item $to -Recurse -Force
  }
  Write-Host 'Crewfloor removed.'
  return
}

# Say this first. Everything else works without Node, so it never stops the installation.
. (Join-Path $PSScriptRoot 'node.ps1')
$node = Get-NodeState
$nodeReady = $node.state -eq 'ready'
if (!$nodeReady) {
  if ($node.state -eq 'old') { Write-Host "Node.js $($node.version) is too old." } else { Write-Host 'Node.js 24 was not found.' }
  Write-Host 'Crewfloor will still show your agents, launch work and run local checks.'
  Write-Host 'Only project notes and connecting Codex with Claude Code need it. You can add it later from https://nodejs.org.'
  Write-Host ''
}

New-Item $to -ItemType Directory -Force | Out-Null
foreach ($f in 'office.ps1', 'operations.ps1', 'git-jobs.ps1', 'local-checks.ps1', 'presence.ps1', 'workflow.ps1', 'node.ps1', 'memory.ps1', 'memory.cjs', 'peer.cjs', 'bridge-wake.cjs', 'bridge-context.cjs', 'bridge-opencode.mjs', 'bridge.ps1', 'setup.ps1', 'bridge.cjs', 'bridge-connect.cjs', 'bridge-mcp.cjs', 'bridge-turn.cjs', 'codex-status.cjs', 'tray.ps1', 'ui-assets.ps1', 'index.html', 'hook.ps1', 'hook-config.ps1', 'install-hooks.ps1', 'install.ps1') {
  Copy-Item (Join-Path $PSScriptRoot $f) $to -Force
}
. (Join-Path $PSScriptRoot 'ui-assets.ps1')
New-Item (Join-Path $to 'ui') -ItemType Directory -Force | Out-Null
foreach ($asset in $officeAssets) {
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot $asset) -Destination (Join-Path $to $asset) -Force
  Unblock-File -LiteralPath (Join-Path $to $asset)
}
Unblock-File "$to\*"
& (Join-Path $to 'install-hooks.ps1')

$s = $shell.CreateShortcut($menu)
$s.TargetPath = 'powershell.exe'
$s.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$to\office.ps1`" -Tray"
$s.WindowStyle = 7
$s.Save()
$wasEnabled=(Test-Path -LiteralPath $legacyLink) -and $shell.CreateShortcut($legacyLink).Arguments.Contains((Join-Path $to 'office.ps1'))
if ($StartAtLogin -or ($wasEnabled -and !$NoStartup)) { Copy-Item -LiteralPath $menu -Destination $link -Force }
if ($wasEnabled) { Remove-OfficeLink $legacyLink }
if ($NoStartup) { Remove-OfficeLink $link }
Write-Host "Start menu: Crewfloor. Run at sign-in: $(Test-Path -LiteralPath $link)"

if (-not $NoLaunch) {
  Start-Process powershell.exe -ArgumentList $s.Arguments -WindowStyle Hidden
  $running = $false
  for ($i = 0; $i -lt 20 -and !$running; $i++) {
    try { $running = (Invoke-RestMethod 'http://127.0.0.1:8787/health' -TimeoutSec 2).ok } catch { Start-Sleep -Milliseconds 500 }
  }
  if (!$running) { Write-Warning 'Crewfloor is installed but did not answer yet. Open it from the Start menu. Details are in .agent-office\server.log in your user folder.' }
}

$hasClaude = [bool](Get-Command claude -ErrorAction SilentlyContinue)
$hasCodex = [bool](Get-Command codex -ErrorAction SilentlyContinue)
Write-Host ''
Write-Host 'Crewfloor installed -> http://127.0.0.1:8787'
Write-Host "  Claude CLI on PATH: $hasClaude"
Write-Host "  Codex CLI on PATH:  $hasCodex"
Write-Host "  Node.js (optional):  $nodeReady"
Write-Host '  Next: open Setup in Crewfloor. It checks this PC and names the next step. One provider is enough.'
