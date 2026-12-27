# Windows PowerShell. All hook and configuration activity stays in an isolated profile.
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$box=Join-Path ([IO.Path]::GetTempPath()) "CrewfloorReview-$([guid]::NewGuid().ToString('N'))"
$checkout=Join-Path $box 'crewfloor-main'
$profilePath=Join-Path $box 'profile'
$state=Join-Path $profilePath '.agent-office'
$oldClaude=$env:CLAUDE_CONFIG_DIR
$oldCodex=$env:CODEX_HOME
$failures=New-Object Collections.Generic.List[string]
function Verify-Case($test,$label) {
  if ($test) { Write-Host "PASS $label" } else { $failures.Add($label);Write-Host "FAIL $label" }
}
try {
  $env:CLAUDE_CONFIG_DIR=$claude=Join-Path $box 'claude'
  $env:CODEX_HOME=$codex=Join-Path $box 'codex'
  [void](New-Item $state,$checkout,$claude,$codex -ItemType Directory -Force)
  $hook=Join-Path $profilePath 'hook.ps1'
  $code=[IO.File]::ReadAllText("$root\hook.ps1").Replace('Join-Path $HOME ', 'Join-Path $PSScriptRoot ')
  [IO.File]::WriteAllText($hook,$code)
  $base=Join-Path $state 'parent'
  function Send-TestEvent($event,$agent='',$toolId='',$toolInput=$null) {
    $payload=@{hook_event_name=$event;transcript_path="$box\parent.jsonl";cwd=$box;tool_name='Read'}
    if ($agent) { $payload.agent_id=$agent }
    if ($toolId) { $payload.tool_use_id=$toolId }
    if ($null -ne $toolInput) { $payload.tool_input=$toolInput }
    $json=$payload | ConvertTo-Json -Depth 10 -Compress | powershell.exe -NoProfile -ExecutionPolicy Bypass -File $hook
    if ($LASTEXITCODE) {throw 'Test hook failed'}
    if ($json) { return ($json|ConvertFrom-Json) }
  }
  $null=Send-TestEvent 'PermissionRequest' '' 'tool_A'
  $null=Send-TestEvent 'PostToolUse' '' 'tool_B'
  Verify-Case (Test-Path "$base.wait") 'Parallel tool of the same type leaves the requested tool waiting'
  $null=Send-TestEvent 'PostToolUseFailure' '' 'tool_A'
  Verify-Case (!(Test-Path "$base.wait")) 'Matching failure clears the correct wait'
  $requested=[ordered]@{file_path='sensitive-fixture.txt';options=[ordered]@{offset=1;pages=@(1,2)}}
  $null=Send-TestEvent 'PermissionRequest' '' '' $requested
  $mark=[IO.File]::ReadAllLines("$base.wait")
  Verify-Case ($mark[1] -cmatch '^sha256:[A-F0-9]{64}$' -and ($mark -join '') -notmatch 'sensitive-fixture') 'Anonymous wait retains a fingerprint without input text'
  $null=Send-TestEvent 'PostToolUse' '' 'another' @{file_path='sensitive-fixture.txt';options=@{offset=1;pages=@(2,1)}}
  Verify-Case (Test-Path "$base.wait") 'Array order distinguishes anonymous parallel inputs'
  $null=Send-TestEvent 'PostToolUseFailure' '' 'original' ([ordered]@{options=[ordered]@{pages=@(1,2);offset=1};file_path='sensitive-fixture.txt'})
  Verify-Case (!(Test-Path "$base.wait")) 'Object property order does not change the correlation key'
  [IO.File]::WriteAllText("$base.fire",'')
  $blocked=Send-TestEvent 'PreToolUse'
  Verify-Case ($blocked.continue -eq $false -and $blocked.hookSpecificOutput.permissionDecision -eq 'deny') 'Dismissal explicitly denies current Claude tool'
  [IO.File]::Delete("$base.fire")
  [IO.File]::WriteAllText("$base.msg",'lead only')
  [IO.File]::WriteAllText("$base.wait",'Lead action')
  [IO.File]::WriteAllText("$base.event",'PermissionRequest')
  $child=Send-TestEvent 'PostToolUse' 'child'
  Verify-Case (!$child -and [IO.File]::Exists("$base.msg")) 'Child cannot receive lead message'
  Verify-Case ([IO.File]::Exists("$base.wait") -and [IO.File]::ReadAllText("$base.event") -eq 'PermissionRequest') 'Child leaves lead wait and signal intact'
  $lead=Send-TestEvent 'PostToolUse'
  Verify-Case ($lead.hookSpecificOutput.additionalContext -like '*lead only' -and ![IO.File]::Exists("$base.msg")) 'Lead receives the message once'
  [IO.File]::WriteAllText("$base.pass",'{}')
  $null=Send-TestEvent 'Stop' 'child'
  Verify-Case ([IO.File]::Exists("$base.pass")) 'Child stop leaves lead pass alone'
  $null=Send-TestEvent 'Interrupt'
  Verify-Case (![IO.File]::Exists("$base.pass")) 'Interrupt clears pass'
  foreach ($name in 'install-hooks.ps1','hook.ps1','hook-config.ps1','operations.ps1') { Copy-Item "$root\$name" $checkout }
  $settings=Join-Path $claude 'settings.json'
  [IO.File]::WriteAllText($settings,'{"hooks":{"PreToolUse":[{"hooks":[{"type":"command","command":"echo crewfloor/another/hook.ps1"}]}]}}')
  & "$checkout\install-hooks.ps1" | Out-Null
  $installed=[IO.File]::ReadAllText($settings)|ConvertFrom-Json
  Verify-Case ($installed.hooks.Interrupt -and !([IO.File]::ReadAllText("$codex\hooks.json")|ConvertFrom-Json).hooks.Interrupt) 'Interrupt registered only for Claude'
  . "$checkout\operations.ps1"
  $readOnly=New-ReviewPrompt @{} 'fresh' '' 'claude'
  Verify-Case ($readOnly -match 'no Git diff access' -and $readOnly -notmatch 'Examine the current project and any staged') 'Review respects read-only scope'
  $integration=Get-OfficeIntegration
  Verify-Case ($integration.codex -match '5/5' -and $integration.claude -match '5/5|7/7') 'Detect Crewfloor ZIP install'
  & "$checkout\install-hooks.ps1" -Remove | Out-Null
  $kept=[IO.File]::ReadAllText($settings)|ConvertFrom-Json
  Verify-Case ($kept.hooks.PreToolUse.Count -eq 1 -and $kept.hooks.PreToolUse[0].hooks[0].command -like 'echo *') 'Unrelated hook preserved'
  . "$root\local-checks.ps1"
  $repo=Join-Path $box 'source'
  [void](New-Item $repo -ItemType Directory)
  [IO.File]::WriteAllText("$repo\heading.md","Heading"+[Environment]::NewLine+'=======')
  Verify-Case ((Invoke-SourceCheck $repo Scout).issues -eq 0) 'Setext heading is clean'
  [IO.File]::WriteAllText("$repo\conflict.js",'<<<<<<< incoming')
  Verify-Case ((Invoke-SourceCheck $repo Scout).issues -eq 1) 'Unpaired conflict opener flagged'
  if ($failures.Count) { throw "$($failures.Count) failed checks" }
} finally {
  $env:CLAUDE_CONFIG_DIR=$oldClaude
  $env:CODEX_HOME=$oldCodex
  if ((Split-Path $box -Leaf) -match '^CrewfloorReview-[a-f0-9]{32}$' -and (Resolve-Path -LiteralPath $box).Path -eq $box) { Remove-Item -LiteralPath $box -Recurse -Force }
}
