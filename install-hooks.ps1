# Adds (or with -Remove, removes) the Agent Office hooks. Keeps your other hooks and makes a backup.
param(
  [switch]$Remove,
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object Text.UTF8Encoding($false)
$hookScript = (Join-Path $PSScriptRoot 'hook.ps1') -replace '\\', '/'
$cmd = 'powershell -NoProfile -ExecutionPolicy Bypass -File "' + $hookScript + '"'
$pattern = 'agent[-_ ]?office[^"'']*[/\\]hook\.ps1'

function Is-OfficeHook($h) {
  if (-not $h) { return $false }
  $c = "$($h.command)"
  if (-not $c) { return $false }
  $norm = $c -replace '\\', '/'
  if ($norm.ToLowerInvariant().Contains($hookScript.ToLowerInvariant())) { return $true }
  if ($norm -match $pattern) { return $true }
  return $false
}

function Set-Hooks($file, $events) {
  $parent = Split-Path $file
  if (-not (Test-Path $parent)) {
    Write-Host "Skipped $file (folder not found)"
    return
  }
  $raw = $null
  $cfg = New-Object psobject
  if (Test-Path $file) {
    $raw = Get-Content $file -Raw -Encoding UTF8
    if ("$raw".Trim()) {
      try {
        $cfg = $raw | ConvertFrom-Json
      } catch {
        Write-Warning "Could not parse $file as JSON; skipping to avoid corrupting it."
        return
      }
    }
    if (-not $DryRun -and -not (Test-Path "$file.before-agent-office")) {
      Copy-Item $file "$file.before-agent-office"
    }
  }
  if (-not $cfg.hooks) {
    $cfg | Add-Member hooks (New-Object psobject) -Force
  }
  foreach ($e in $events) {
    $existing = @()
    if ($cfg.hooks.PSObject.Properties[$e]) {
      $existing = @($cfg.hooks.$e)
    }
    $keep = @()
    foreach ($entry in $existing) {
      if (-not $entry) { continue }
      if (-not $entry.hooks) {
        $keep += $entry
        continue
      }
      # Preserve sibling hooks inside the same matcher group!
      $innerKeep = @($entry.hooks | Where-Object { $_ -and -not (Is-OfficeHook $_) })
      if ($innerKeep.Count -gt 0) {
        $copy = $entry.PSObject.Copy()
        $copy | Add-Member hooks $innerKeep -Force
        $keep += $copy
      }
    }
    if (-not $Remove) {
      $timeout = if ($e -eq 'PermissionRequest') { 120 } else { 10 }
      $keep += [pscustomobject]@{
        hooks = @([pscustomobject]@{
          type = 'command'
          command = $cmd
          timeout = $timeout
        })
      }
    }
    if ($keep.Count -gt 0) {
      $cfg.hooks | Add-Member $e $keep -Force
    } elseif ($cfg.hooks.PSObject.Properties[$e]) {
      $cfg.hooks.PSObject.Properties.Remove($e)
    }
  }
  $updated=$cfg | ConvertTo-Json -Depth 30
  if ($raw -ceq $updated) { Write-Host "Already configured $file"; return }
  if ($DryRun) {
    Write-Host "[DryRun] Would update $file"
  } else {
    [IO.File]::WriteAllText($file, $updated, $utf8NoBom)
    Write-Host "Updated $file"
  }
}

$claude = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $HOME '.claude' }
$codex = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$events = @('PermissionRequest', 'PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'Stop')
Set-Hooks (Join-Path $claude 'settings.json') ($events + 'PostToolUseFailure')
Set-Hooks (Join-Path $codex 'hooks.json') $events
