# First-run checks. Everything reported here is evidence, and anything not observed stays unknown.
# Checking never changes a file. Adding a folder and setting up hooks need a user action in the dashboard.
$installedRoot=Join-Path $env:LOCALAPPDATA 'AgentOffice'

# OpenCode's own folders. They show that it was used here, not which version it is or whether it is signed in.
function Test-OpenCode {
  return [bool](@('.config\opencode','.local\share\opencode') | Where-Object { [IO.Directory]::Exists((Join-Path $env:USERPROFILE $_)) })
}

function Test-ProviderRan($name) {
  $sessions=if ($name -eq 'claude') { Join-Path $claude 'projects' } else { Join-Path $codex 'sessions' }
  return [bool](Get-ChildItem -LiteralPath $sessions -ErrorAction SilentlyContinue | Select-Object -First 1)
}

function Get-ProviderSetup($name) {
  $root=if ($name -eq 'claude') { $claude } else { $codex }
  $hooks=(Get-HookState $name).state
  # The marker proves that a hook ran once. It says nothing about trust or sessions since then.
  # One from before the last settings change may belong to hooks that were removed, so it does not count.
  $marker=Get-ChildItem -LiteralPath $state -File -Filter '*.hooked' -ErrorAction SilentlyContinue |
    Where-Object { ($_.BaseName -like 'rollout-*') -eq ($name -eq 'codex') } | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
  $changed=[IO.File]::GetLastWriteTimeUtc((Join-Path $root $(if ($name -eq 'claude') { 'settings.json' } else { 'hooks.json' })))
  $cli=Get-CliReadiness $name
  return @{
    # A settings folder alone does not prove that the app is installed or has run.
    folder=(Test-Path -LiteralPath $root -PathType Container)
    ran=(Test-ProviderRan $name)
    hooks=$hooks
    signal=$(if ($marker -and $marker.LastWriteTimeUtc -gt $changed) { $marker.LastWriteTimeUtc.ToString('o') } else { '' })
    launch=$cli.launch; cli=$cli.status
  }
}

# Reading the connection needs Node. An entry in the project files is a hint without it. It may also come from a teammate.
function Test-BridgeEntry($cwd) {
  foreach ($pair in @(@('.mcp.json','"crewfloor"\s*:'),@('.codex\config.toml','(?m)^\s*\[\s*["'']?mcp_servers["'']?\s*\.\s*["'']?crewfloor\b'),@('.opencode\plugins\crewfloor.js','crewfloor\('))) {
    try {
      $file=[IO.FileInfo]::new([IO.Path]::Combine($cwd,$pair[0]))
      if ($file.Exists -and $file.Length -lt 1MB -and [IO.File]::ReadAllText($file.FullName) -match $pair[1]) { return $true }
    } catch {}
  }
  return $false
}

# Whether this PC has used the bridge and a known project still has an entry. Skips network drives, which can be slow to answer.
function Test-AnyBridgeEntry {
  if (![IO.File]::Exists((Join-Path $state 'bridge.sqlite'))) { return $false }
  foreach ($cwd in Get-LocalFolders) {
    try { if ([IO.DriveInfo]::new($cwd.Substring(0,1)).DriveType -eq 'Fixed' -and (Test-BridgeEntry $cwd)) { return $true } } catch {}
  }
  return $false
}

function Get-OfficeSetup($q) {
  $node=Get-NodeState
  $node=@{state=$node.state;version=$node.version;path=$node.path;clients=(Get-ClientNodeState)}
  $result=@{ok=$true;node=$node;claude=(Get-ProviderSetup 'claude');codex=(Get-ProviderSetup 'codex');installed=($officeRoot -eq $installedRoot);project=$null;linked=$false;opencode=(Test-OpenCode)}
  if ($q.cwd) {
    if ($q.cwd -isnot [string] -or @(Get-LocalFolders) -notcontains $q.cwd) { return @{ok=$false;message='Pick a known local project.'} }
    $project=@{cwd=$q.cwd;added=(Test-AddedFolder $q.cwd);bridge=$null;problem='';entry=(Test-BridgeEntry $q.cwd)}
    if ($result.node.state -eq 'ready') {
      $bridgeState=Invoke-ProjectBridge @{op='list';cwd=$q.cwd}
      if ($bridgeState.ok) { $project.bridge=@{enabled=$bridgeState.enabled;configured=$bridgeState.configured;seen=$bridgeState.seen;listening=$bridgeState.listening;crew=$bridgeState.crew} }
      else { $project.problem=$bridgeState.message }
    }
    $result.project=$project
  } else { $result.linked=Test-AnyBridgeEntry }
  return $result
}

function Repair-OfficeHooks {
  # Running from a download would point provider settings at a folder the user may delete.
  if ($officeRoot -ne $installedRoot) { return @{ok=$false;message='Run Install.cmd first. Hooks are set up from the installed copy.'} }
  # A leftover settings folder is not a provider that the user works with.
  $used=@('claude','codex' | Where-Object { Test-ProviderRan $_ })
  if (!$used) { return @{ok=$false;message='No hooks were added. Open Claude Code or Codex once, then try again.'} }
  $script=Join-Path $officeRoot 'install-hooks.ps1'
  $proc=$null
  try {
    $proc=Start-Process (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -WindowStyle Hidden -PassThru -ArgumentList "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$script`"" -ErrorAction Stop
    $null=$proc.Handle
    if (!$proc.WaitForExit(15000)) { try { $proc.Kill() } catch {}; return @{ok=$false;message='Hook setup did not finish. Try again.'} }
    if ($proc.ExitCode -ne 0) { return @{ok=$false;message='Hook setup failed. Your settings were backed up before any change.'} }
  } catch { return @{ok=$false;message='Could not start hook setup.'} } finally { if ($proc) { $proc.Dispose() } }
  $script:nextCheck=[DateTime]::MinValue
  # Report each provider. One working provider must not hide a problem with the other.
  $names=@{claude='Claude Code';codex='Codex'}
  $done=@(); $failed=@()
  foreach ($name in $used) {
    $hooks=Get-HookState $name
    if ($hooks.state -eq 'ready') { $done+=$names[$name] }
    elseif ($hooks.state -eq 'unreadable') { $failed+="$($names[$name]) settings could not be read, so they were left alone." }
    else { $failed+="$($names[$name]) hooks are still incomplete." }
  }
  $ready=if ($done) { "Hooks are set up for $($done -join ' and '). Restart open sessions." } else { '' }
  if ($failed) { return @{ok=$false;message="$ready $($failed -join ' ')".Trim()} }
  return @{ok=$true;message="$ready$(if ($done -contains 'Codex') { ' Codex asks you to review them first.' })"}
}

function Test-AddedFolder($cwd) { return [bool]($meta.projects | Where-Object { $_.source -eq 'user' -and $_.cwd -eq $cwd }) }

function Add-OfficeFolder($q) {
  $no={ param($why) @{ok=$false;message=$why} }
  if ($q.cwd -isnot [string]) { return & $no 'Enter a folder path.' }
  # Explorer's Copy as path adds quotes.
  $path=$q.cwd.Trim().Trim('"').Trim()
  if ($path -notmatch '^[A-Za-z]:[\\/]' -or $path -match '["<>|?*\x00-\x1f]') { return & $no 'Enter a full local path, such as C:\work\my-app.' }
  try { $path=[IO.Path]::GetFullPath($path).TrimEnd('\') } catch { return & $no 'That path is not valid.' }
  if (![IO.Directory]::Exists("$path\")) { return & $no 'Folder not found.' }
  $broad=@($HOME,$env:USERPROFILE,$env:SystemRoot,$env:ProgramFiles,$env:APPDATA,$env:LOCALAPPDATA) | Where-Object { $_ } | ForEach-Object { $_.TrimEnd('\') }
  if ($path.Length -le 3 -or $broad -contains $path) { return & $no 'Choose a project folder, not a drive, your user folder or a system folder.' }
  # Get-LocalFolders also lists Crewfloor's own folder, which is a project only if agents have worked there.
  $listed=@($meta.projects | ForEach-Object { $_.cwd })+@($cache.Values | ForEach-Object { $_.data.cwd }) | Where-Object { $_ }
  $known=$listed | Where-Object { $_.Replace('/','\').TrimEnd('\') -eq $path } | Select-Object -First 1
  if ($known) { return @{ok=$true;cwd=$known;message='That folder is already listed.'} }
  if (@($officeRoot,$installedRoot) -contains $path) { return & $no 'That is the folder Crewfloor runs from. Choose your own project folder.' }
  Remember-Project 'user' $path
  return @{ok=$true;cwd=$path;message='Folder added.'}
}

function Remove-OfficeFolder($q) {
  if ($q.cwd -isnot [string] -or !(Test-AddedFolder $q.cwd)) { return @{ok=$false;message='Only a folder you added can be removed.'} }
  if ([IO.File]::Exists((Join-Path $state 'bridge.sqlite'))) {
    $bridgeState=Invoke-ProjectBridge @{op='list';cwd=$q.cwd}
    if (!$bridgeState.ok) { return @{ok=$false;message="Could not check the connection first. $($bridgeState.message)"} }
    if ($bridgeState.enabled -or $bridgeState.configured.claude -or $bridgeState.configured.codex -or $bridgeState.configured.opencode) { return @{ok=$false;message='Disconnect the agents in this folder first.'} }
  }
  $meta.projects=@($meta.projects | Where-Object { !($_.source -eq 'user' -and $_.cwd -eq $q.cwd) })
  Save-Meta
  return @{ok=$true;message='Folder removed from Crewfloor. Its files were not touched.'}
}
