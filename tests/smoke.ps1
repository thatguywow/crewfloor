$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
foreach ($file in Get-ChildItem -LiteralPath $root -Filter '*.ps1') {
  $errors = $null
  [void][Management.Automation.Language.Parser]::ParseFile($file.FullName, [ref]$null, [ref]$errors)
  if ($errors) { throw ($errors | Out-String) }
}
function Assert-Office($condition, $why) {
  if (!$condition) { throw $why }
}
# Run the actual server functions and child hook with a private test home.
$temp = [IO.Path]::GetTempPath()
$testHome = Join-Path $temp "agent-office-test-$([guid]::NewGuid().ToString('N'))"
$null = New-Item -ItemType Directory -Path $testHome
try {
  $officeCode = [IO.File]::ReadAllText((Join-Path $root 'office.ps1'))
  $officeCode = $officeCode.Substring(0,$officeCode.IndexOf('$listener = New-Object'))
  $officeCode = $officeCode.Replace('Join-Path $HOME ', 'Join-Path $testHome ').Replace('Join-Path $PSScriptRoot ', 'Join-Path $root ')
  . ([scriptblock]::Create($officeCode))
  $ErrorActionPreference = 'Stop'
  # Emulate a socket that becomes readable precisely during the readiness check.
  $probe=[pscustomobject]@{Available=0;Client=$null;Data=[IO.MemoryStream]::new([Text.Encoding]::ASCII.GetBytes("GET /health HTTP/1.1`r`nHost: localhost`r`n`r`n"))}
  $probe.Client=$probe
  $probe | Add-Member ScriptMethod Poll {param($us,$mode) $this.Available=[int]$this.Data.Length; return $true}
  $probe | Add-Member ScriptMethod GetStream {return $this.Data}
  $arrival=@{client=$probe;buffer=[IO.MemoryStream]::new()}
  try {
    $request=Read-OfficeClient $arrival
    if (!$request) { $request=Read-OfficeClient $arrival }
    if ($request.path -ne '/health') { throw 'Dropped a request arriving during socket polling' }
  } finally { $probe.Data.Dispose();$arrival.buffer.Dispose() }
  $codex = Join-Path $testHome 'codex'
  $claude = Join-Path $testHome 'claude'
  $null = New-Item "$codex\sessions","$claude\projects" -ItemType Directory
  $hook = Join-Path $testHome 'hook.ps1'
  $hookCode = [IO.File]::ReadAllText((Join-Path $root 'hook.ps1')).Replace('Join-Path $HOME ', 'Join-Path $PSScriptRoot ')
  [IO.File]::WriteAllText($hook,$hookCode)
  $repo = Join-Path $testHome 'test repo'
  git init -q $repo
  git -C $repo -c user.email=fixture@example.invalid -c user.name=Fixture -c commit.gpgsign=false commit --allow-empty -qm fixture
  Assert-Office ($LASTEXITCODE -eq 0) 'Could not create fixture repo'
  $tree = New-OfficeWorktree $repo 'codex'
  Assert-Office ((git -C $tree.cwd branch --show-current) -eq $tree.branch) 'Wrong worktree branch'
  $session = "$codex\sessions\rollout-test.jsonl"
  $other = "$claude\projects\second.jsonl"
  $fixture = @(
    @{payload=@{cwd=$repo}}
    @{payload=@{type='token_count';info=@{last_token_usage=@{total_tokens=30};total_token_usage=@{input_tokens=300;cached_input_tokens=200;output_tokens=40};model_context_window=8000}}}
    @{payload=@{type='custom_tool_call';name='apply_patch';input='*** Update File: app.js'}}
  )
  $fixture | ForEach-Object { ConvertTo-Json $_ -Depth 8 -Compress } | Set-Content -LiteralPath $session -Encoding UTF8
  @{cwd=$tree.cwd;type='assistant';message=@{usage=@{input_tokens=10;cache_read_input_tokens=20;cache_creation_input_tokens=30;output_tokens=40}}} | ConvertTo-Json -Depth 6 -Compress | Set-Content -LiteralPath $other -Encoding UTF8
  foreach ($id in 'rollout-test','second') { [IO.File]::WriteAllText("$state\$id.hooked",'') }
  $agents = @(Get-Agents)
  $one = $agents | Where-Object source -eq 'codex'
  $two = $agents | Where-Object source -eq 'claude'
  Assert-Office ($agents.Count -eq 2 -and $one.inTok -eq 100 -and $one.cacheTok -eq 200 -and $one.tokens -eq 30 -and $one.sessionTokens -eq 340 -and $one.edits.Count -eq 1) "Codex parse failed $(ConvertTo-Json $agents -Depth 5)"
  Assert-Office ($two.tokens -eq 100 -and $two.writeTok -eq 30) 'Claude usage failed'
  # Other tools can still append to a Claude transcript while the terminal waits.
  [IO.File]::WriteAllText("$state\second.wait","Bash")
  [IO.File]::SetLastWriteTimeUtc("$state\second.wait",[DateTime]::UtcNow.AddMinutes(-2))
  Assert-Office ((Get-Agents | Where-Object source -eq 'claude').kind -eq 'wait') 'Parallel transcript activity hid an unresolved Claude wait'
  [IO.File]::SetLastWriteTimeUtc("$state\second.wait",[DateTime]::UtcNow.AddMinutes(-31))
  Assert-Office ((Get-Agents | Where-Object source -eq 'claude').kind -ne 'wait') 'Abandoned Claude wait outlived its session horizon'
  [IO.File]::Delete("$state\second.wait")
  # Age alone cannot prove completion. A live desktop turn takes priority over an old transcript.
  $oldTime=[DateTime]::UtcNow.AddMinutes(-6)
  [IO.File]::SetLastWriteTimeUtc($session,$oldTime)
  [IO.File]::SetLastWriteTimeUtc("$state\rollout-test.hooked",$oldTime)
  $quiet=Get-Agents | Where-Object source -eq 'codex'
  Assert-Office ($quiet.kind -eq 'quiet') 'Quiet session was marked as finished'
  $script:nextDesktopCheck=[DateTime]::UtcNow.AddMinutes(2)
  $script:desktopRows['rollout-test.jsonl']=@{providerName='Rook';status='inProgress';item='commandExecution';edits=@('src/owned.js','src/OWNED.js');at=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();started=0}
  $busy=Get-Agents | Where-Object source -eq 'codex'
  Assert-Office ($busy.kind -eq 'run' -and $busy.title -eq 'Rook' -and $crewNames -contains $busy.customName) 'Desktop activity or identity lost'
  Assert-Office ($busy.edits.Count -eq 2 -and $busy.edits[0] -eq (Join-Path $repo 'src\owned.js')) 'Desktop edit metadata missing or duplicated'
  $script:desktopRows['rollout-test.jsonl'].status='completed'
  Assert-Office ((Get-Agents | Where-Object source -eq 'codex').kind -eq 'done') 'Completion not detected'
  $script:desktopRows=@{}
  [IO.File]::SetLastWriteTimeUtc($session,[DateTime]::UtcNow)
  $guard=Join-Path $testHome 'guard.jsonl'
  [IO.File]::WriteAllText($guard,'{"type":"session_meta","payload":{"source":{"subagent":{"other":"guardian"}}}}')
  Assert-Office (Parse (Get-Item $guard) 'codex').internal 'Internal agent not recognized'
  [IO.File]::WriteAllText($guard,'{"type":"session_meta","payload":{"source":{"subagent":{"thread_spawn":{"agent_nickname":"Birch","parent_thread_id":"12345678-1234-1234-1234-123456789abc"}}}}}')
  $spawn=Parse (Get-Item $guard) 'codex'
  Assert-Office ($spawn.sub -and $spawn.providerName -eq 'Birch' -and $spawn.parentId) 'Provider nickname or parent missing'
  Write-Host 'Passed live status, quiet sessions, system agents and provider identity.'
  $null = Act @{action='broadcast';text='fixture';cwd=$repo}
  Assert-Office ((Test-Path "$state\rollout-test.msg") -and !(Test-Path "$state\second.msg")) 'Broadcast escaped project'
  $rule = @{command='git status';enabled=$true;cwd=$repo}
  Assert-Office (!(Save-Rules @($rule))) 'Rule save failed'
  $request = @{hook_event_name='PermissionRequest';tool_name='Bash';cwd=$repo;transcript_path=$session;tool_input=@{command='git status'}}
  function Invoke-TestHook {
    $request | ConvertTo-Json -Depth 6 -Compress | powershell.exe -NoProfile -ExecutionPolicy Bypass -File $hook
  }
  $request.hook_event_name='PostToolUse'
  $delivered=Invoke-TestHook|ConvertFrom-Json
  Assert-Office ($delivered.hookSpecificOutput.additionalContext -match 'fixture' -and (Get-Agents|Where-Object source -eq 'codex').delivery -eq 'Picked up') 'Missing pickup receipt'
  Queue-OfficeMessage "$state\rollout-test" 'expired fixture'
  [IO.File]::SetLastWriteTimeUtc("$state\rollout-test.msg",[DateTime]::UtcNow.AddMinutes(-35))
  Assert-Office (!(Invoke-TestHook) -and (Get-Agents|Where-Object source -eq 'codex').delivery -eq 'Expired') 'Expired message delivered'
  $request.hook_event_name='PermissionRequest'
  $auto = Invoke-TestHook | ConvertFrom-Json
  Assert-Office ($auto.hookSpecificOutput.decision.behavior -eq 'allow') 'Exact rule failed'
  $request.cwd = $tree.cwd
  Assert-Office (!(Invoke-TestHook)) 'Rule matched a different folder'
  $request.cwd = $repo
  Assert-Office (!(Save-Rules @())) 'Clearing project rules failed'
  $request.cwd = $repo
  $granted = Act @{action='sessionPass';id=$session;commands=@('git status');minutes=15}
  Assert-Office $granted.ok "Session pass failed: $($granted.message)"
  $request.transcript_path = "$codex\sessions\another.jsonl"
  Assert-Office (!(Invoke-TestHook)) 'Pass applied to sibling in same project'
  $request.transcript_path = $session
  $allowed = Invoke-TestHook | ConvertFrom-Json
  Assert-Office ($allowed.hookSpecificOutput.decision.behavior -eq 'allow') 'Pass did not apply to selected lead'
  $invalid = Act @{action='sessionPass';id=$session;commands=@('npm test');minutes=15}
  Assert-Office (!$invalid.ok) 'Unexpected command in pass'
  $request.tool_input.command = 'git status && echo extra'
  Assert-Office (!(Invoke-TestHook)) 'Non-exact command matched'
  $request.tool_input.command = 'git status'
  $request.hook_event_name='Stop'
  $null=Invoke-TestHook
  $request.hook_event_name='PermissionRequest'
  Assert-Office (!(Invoke-TestHook)) 'Pass survived turn end'
  $null=Act @{action='sessionPass';id=$session;commands=@('git status');minutes=30}
  $null=Act @{action='sessionPass';id=$session;revoke=$true}
  Assert-Office (!(Invoke-TestHook)) 'Pass survived revocation'
  $null=Act @{action='sessionPass';id=$session;commands=@('git status');minutes=15}
  $passFile=Join-Path $state 'rollout-test.pass'
  $expired=[IO.File]::ReadAllText($passFile) | ConvertFrom-Json
  $expired.until=[DateTime]::UtcNow.AddMinutes(-1).ToString('o')
  [IO.File]::WriteAllText($passFile,($expired | ConvertTo-Json))
  Assert-Office (!(Invoke-TestHook)) 'Expired pass matched'
  $rid = [guid]::NewGuid().ToString('N')
  @{requestId=$rid;text='Edit'} | ConvertTo-Json | Set-Content "$state\rollout-test.$rid.ask" -Encoding UTF8
  $pendingAgent = Get-Agents | Where-Object source -eq 'codex'
  Assert-Office ($pendingAgent.askDetail.requestId -eq $rid) 'Missing approval'
  $stale = Act @{action='allow';id=$session;requestId=('0'*32)}
  Assert-Office ($stale -like '*expired*') 'Stale request accepted'
  $null = Act @{action='deny';id=$session;requestId=$rid;reason='Fixture denied'}
  Assert-Office (Test-Path "$state\rollout-test.$rid.answer") 'Request decision missing'
  # Full hook handshake via stdin/stdout, with the older fixture still present.
  [IO.File]::WriteAllText("$state\office-open",'')
  $request.tool_name='Edit'
  $request.tool_input=@{file_path='app.js';old_string='old';new_string='updated'}
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = 'powershell.exe'
  $info.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $hook + '"'
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.RedirectStandardInput = $true
  $info.RedirectStandardOutput = $true
  $child = [Diagnostics.Process]::Start($info)
  try {
    $child.StandardInput.WriteLine(($request | ConvertTo-Json -Depth 6 -Compress))
    $child.StandardInput.Close()
    for ($i=0; $i -lt 50; $i++) {
      $active = Get-Agents | Where-Object source -eq 'codex'
      if ($active.askDetail.newStr -eq 'updated') { break }
      Start-Sleep -Milliseconds 100
    }
    Assert-Office ($active.askDetail.oldStr -eq 'old') 'Live fixture preview failed'
    $null = Act @{action='deny';id=$session;requestId=$active.askDetail.requestId;reason='Fixture denied'}
    Assert-Office ($child.WaitForExit(5000)) 'Hook did not receive decision'
    $decision = ($child.StandardOutput.ReadToEnd() | ConvertFrom-Json).hookSpecificOutput.decision
    Assert-Office ($decision.behavior -eq 'deny' -and $decision.message -eq 'Fixture denied') 'Wrong decision'
  } finally {
    if (!$child.HasExited) { $child.Kill(); $child.WaitForExit() }
    $child.Dispose()
  }
  Add-Type -AssemblyName System.Drawing
  $trayCode=[IO.File]::ReadAllText((Join-Path $root 'tray.ps1'))
  $begin=$trayCode.IndexOf('function New-OfficeIcon')
  . ([scriptblock]::Create($trayCode.Substring($begin,$trayCode.IndexOf('function Update-OfficeTray')-$begin)))
  foreach ($n in 0,1,13) {
    $icon=New-OfficeIcon $n
    Assert-Office ($icon.Width -eq 32) 'Tray icon failed'
    $icon.Dispose()
  }
  $oldClaude = $env:CLAUDE_CONFIG_DIR
  $oldCodex = $env:CODEX_HOME
  try {
    $env:CLAUDE_CONFIG_DIR = $claude
    $env:CODEX_HOME = $codex
    $settings = Join-Path $claude 'settings.json'
    [IO.File]::WriteAllText($settings,'{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"echo keep"}]}]}}')
    & (Join-Path $root 'install-hooks.ps1')
    $signals=Get-OfficeIntegration
    if ($root -match 'agent[-_ ]?office') {
      Assert-Office ($signals.claude -match '5/5' -and $signals.codex -match '5/5') 'Integration detection failed'
    }
    $fixtureSettings = [IO.File]::ReadAllText($settings) | ConvertFrom-Json
    $fixtureSettings.hooks.Stop[1].hooks += $fixtureSettings.hooks.Stop[0].hooks[0]
    [IO.File]::WriteAllText($settings,($fixtureSettings | ConvertTo-Json -Depth 12))
    & (Join-Path $root 'install-hooks.ps1') -Remove
    $remaining = [IO.File]::ReadAllText($settings) | ConvertFrom-Json
    Assert-Office ($remaining.hooks.Stop.Count -eq 2 -and $remaining.hooks.Stop[1].hooks[0].command -eq 'echo keep') 'Sibling hook lost'
    Assert-Office (Test-Path -LiteralPath "$settings.before-agent-office") 'No settings backup'
  } finally {
    $env:CLAUDE_CONFIG_DIR=$oldClaude
    $env:CODEX_HOME=$oldCodex
  }
  # Verify helper boundaries, concrete regressions, repeat checks and stale snapshots.
  $bad=Join-Path $repo 'example.ps1'
  [IO.File]::WriteAllText($bad,'function Bad {')
  $start=Get-OfficeInventory $repo
  Assert-Office ($start.commit.Length -ge 40 -and $start.files.Count -eq 1) 'No revision baseline'
  function Run-LocalFixture($role) {
    $reply=Act @{action='localCheck';role=$role;cwd=$repo}
    Assert-Office $reply.ok "Local launch: $($reply.message)"
    Assert-Office ($launches[0].process.WaitForExit(30000)) 'Local worker timed out'
    Update-Launches $agents
    $v=$launches[0].view
    Assert-Office ($v.status -eq 'Report ready') "Local worker failed: $($v.hint)"
    return $v
  }
  $failed=Run-LocalFixture 'Lint'
  Assert-Office ($failed.issues -gt 0) 'Invalid PowerShell missed'
  [IO.File]::WriteAllText($bad,'function Good {}')
  $end=Get-OfficeInventory $repo
  Assert-Office ((Compare-OfficeInventory $start $end) -eq 'example.ps1') 'Change missed'
  $fixed=Run-LocalFixture 'Lint'
  Assert-Office ($fixed.cleared.Count -gt 0 -and $fixed.cleared[0] -match 'example.ps1') 'Missing per-finding verification'
  Assert-Office ($fixed.issues -eq 0 -and $fixed.previousIssues -gt 0) 'Recheck failed'
  [IO.File]::WriteAllText($bad,'<<<<<<< incoming')
  Assert-Office ((Run-LocalFixture 'Scout').issues -eq 1) 'Conflict marker missed'
  Assert-Office ((Run-LocalFixture 'Relay').checked -eq 1) 'Hook probe failed'
  Assert-Office (!(Act @{action='localCheck';role='arbitrary';cwd=$repo}).ok) 'Unexpected role accepted'
  Assert-Office (!(Act @{action='localCheck';role='Scout';cwd=$testHome}).ok) 'Unexpected folder accepted'
  Write-Host 'Passed local workers, regression recheck, hook relay and revision comparison.'
  # Verify durable task state, guarded dependencies, background checks and demo-independent data.
  $first=Act @{action='workflow';op='add';role='Testing';text='private fixture';cwd=$repo}
  $next=Act @{action='workflow';op='add';role='Lint';text='local verification';cwd=$repo;depends=$first.id}
  Assert-Office ($first.ok -and $next.ok -and (Read-Workflow).tasks.Count -eq 2) "Persistence failed: $($workflow.problem)"
  Assert-Office (!(Act @{action='workflow';op='remove';id=$first.id}).ok) 'Removed unsatisfied dependency'
  Assert-Office (!(Act @{action='workflow';op='accept';id=$next.id}).ok) 'Accepted blocked task'
  Assert-Office (Act @{action='workflow';op='accept';id=$first.id}).ok 'Manual acceptance failed'
  Assert-Office (Act @{action='workflow';op='watch';cwd=$repo;enabled=$true}).ok 'Could not watch project'
  $turn=@{source='codex';cwd=$repo;id='demo-turn';sessionKey='turn-000001';kind='done';now='Finished the turn'}
  Observe-OfficeTurns @($turn)
  Assert-Office (!$verifyDue.Count) 'Replayed historical completion'
  $turn.kind='think'; Observe-OfficeTurns @($turn)
  $turn.kind='done'; Observe-OfficeTurns @($turn); Observe-OfficeTurns @($turn)
  Assert-Office ($verifyDue.Count -eq 1) 'Missed completion'
  [IO.File]::WriteAllText($bad,'function Fixed {}')
  $verifyDue[$repo]=[DateTime]::UtcNow.AddSeconds(-1)
  $countBefore=$launches.Count
  Invoke-DueChecks
  Invoke-DueChecks
  Assert-Office ($launches.Count -eq $countBefore+2 -and $launches[0].view.automatic) 'Unexpected automatic run count'
  foreach ($job in $launches[0..1]) { Assert-Office ($job.process.WaitForExit(15000)) 'Automatic check timed out' }
  Update-Launches $agents
  $lint=$launches[0].view
  Assert-Office ($lint.role -eq 'Lint' -and !$lint.issues) 'Automatic Lint failed'
  Assert-Office (Act @{action='workflow';op='link';id=$next.id;run=$lint.key}).ok 'Missing run link'
  Assert-Office ($lint.scoped -and $lint.checked -eq 1 -and $coverage[$repo].syntax[0] -eq 'example.ps1') 'Wrong automatic coverage'
  Assert-Office (!(Act @{action='workflow';op='accept';id=$next.id;run=$lint.key}).ok) 'Scoped check signed off project'
  $turn.kind='think'; Observe-OfficeTurns @($turn)
  $turn.kind='done'; Observe-OfficeTurns @($turn)
  $verifyDue[$repo]=[DateTime]::MinValue
  Invoke-DueChecks
  Assert-Office ($coverage[$repo].summary -match 'checks skipped' -and !$coverage[$repo].run.Count) 'Unchanged turn started checks'
  $turn.kind='think'; Observe-OfficeTurns @($turn)
  [IO.File]::WriteAllText((Join-Path $repo 'new.js'),'// fixture')
  [IO.File]::WriteAllText((Join-Path $repo 'image.txt'),'fixture')
  $turn.kind='done'; Observe-OfficeTurns @($turn)
  $verifyDue[$repo]=[DateTime]::MinValue
  Invoke-DueChecks
  $scoped=$launches[0]
  Assert-Office ($coverage[$repo].run.Count -eq 1 -and $coverage[$repo].outside[0] -eq 'image.txt' -and $scoped.view.role -eq 'Scout') 'Unexpected JS plan'
  Assert-Office ($scoped.process.WaitForExit(15000)) 'Targeted Scout timed out'
  Update-Launches $agents
  Assert-Office ($scoped.view.checked -eq 1 -and !$scoped.view.cleared.Count -and !(Test-Path -LiteralPath ($scoped.path+'.paths'))) 'Scope leak or false clean result'
  Assert-Office (!(Act @{action='localCheck';role='Lint';cwd=$repo;repeat=$scoped.view.key}).ok) 'Reused incompatible scope'
  Assert-Office (Act @{action='localCheck';role='Scout';cwd=$repo;repeat=$scoped.view.key}).ok 'Could not repeat scope'
  Assert-Office ($launches[0].process.WaitForExit(15000)) 'Repeat timed out'
  Update-Launches $agents
  Assert-Office ($launches[0].view.checked -eq 1 -and !$launches[0].view.automatic) 'Incorrect repeat'
  $lint=Run-LocalFixture 'Lint'
  Assert-Office (Act @{action='workflow';op='link';id=$next.id;run=$lint.key}).ok 'Failed to link full run'
  [IO.File]::WriteAllText($bad,'function Changed {}')
  Assert-Office (!(Act @{action='workflow';op='accept';id=$next.id;run=$lint.key}).ok) 'Accepted stale report'
  $lint=Run-LocalFixture 'Lint'
  Assert-Office (Act @{action='workflow';op='link';id=$next.id;run=$lint.key}).ok 'Failed to relink'
  Assert-Office (Act @{action='workflow';op='accept';id=$next.id;run=$lint.key}).ok 'Clean recheck rejected'
  $saved=Read-Workflow
  Assert-Office ($saved.tasks[1].accepted -and $saved.watched -contains $repo) 'Reload failed'
  Assert-Office (($saved.events | ConvertTo-Json) -notmatch 'private fixture') 'Timeline contains task text'
  Assert-Office (Act @{action='workflow';op='watch';cwd=$repo;enabled=$false}).ok 'Could not stop watching'
  Assert-Office (Act @{action='workflow';op='remove';id=$first.id}).ok 'Could not remove accepted task'
  Assert-Office (Act @{action='workflow';op='clear'}).ok 'Timeline clear failed'
  Assert-Office (!(Read-Workflow).events.Count -and (Read-Workflow).tasks.Count -eq 1) 'Clear touched task data'
  Write-Host 'Passed persisted queue, dependency checks, automatic runs and project history.'
  $brief=Act @{action='workflow';op='add';role='General';cwd=$repo;text='Handoff fixture';handoff=$true}
  $savedBrief=(Read-Workflow).tasks | Where-Object { $_.id -eq $brief.id }
  Assert-Office ($brief.ok -and $savedBrief.handoff -and $savedBrief.text -eq 'Handoff fixture') 'Handoff missing after reload'
  Assert-Office (Act @{action='workflow';op='remove';id=$brief.id}).ok 'Handoff deletion failed'
  Assert-Office ($brief.id -notin (Read-Workflow).tasks.id) 'Deleted handoff still present'
  # Substitute a local, non-networked CLI fixture for both providers.
  $fakeCli = Join-Path $testHome 'test provider.ps1'
  [IO.File]::WriteAllText($fakeCli,@'
$body=[Console]::In.ReadToEnd()
if ($body -match 'FAKE_FAILURE') { [Console]::Error.WriteLine('401 authentication sample-private-detail'); exit 3 }
if ($body -match 'QUICK_FIXTURE' -and ($body -notmatch 'Small task' -or ($args -join ' ') -notmatch '--effort low --verbosity low')) { exit 8 }
if ($body -match 'three relevant files' -and $args -contains 'read-only' -and ($args -join ' ') -notmatch '--effort low --verbosity low') { exit 9 }
if ($args -contains '--json') { '{"type":"thread.started","thread_id":"12345678-1234-1234-1234-123456789abc"}'; exit 0 }
if ($args -contains 'read-only' -and $args -contains '--ephemeral' -and $args -contains '--no-read-memories') { 'Codex fixture' }
elseif ($args -contains '--restricted' -and $args -contains 'Read,Glob,Grep' -and $args -notcontains 'acceptEdits') { 'Claude fixture' }
else { exit 7 }
if ($body -match 'ONLY_IN_INFORMED') { 'includes history' }
'@)
  function Find-Cli($name) { return $fakeCli }
  # Check the browser command contract with a temporary repository. The
  # preview path comes from the session, even if a different path is sent.
  $cache['diff-fixture']=@{data=@{cwd=$repo;project='fixture';branch='test'}}
  try {
    $preview=Act @{action='gitDiff';id='diff-fixture';cwd='no-such-folder'}
    Assert-Office ($preview.pending -and $preview.key) 'Preview did not start in background'
    for ($wait=0;$wait -lt 120 -and $preview.pending;$wait++) {
      Start-Sleep -Milliseconds 100
      $preview=Act @{action='diffResult';key=$preview.key}
    }
    Assert-Office ($preview.ok -and $preview.cwd -eq $repo -and $preview.diff -match '## Staged') "Unexpected preview: $($preview.message)"
  } finally { Close-OfficeDiffs; $cache.Remove('diff-fixture') }
  $invalid=Act @{action='hire';source='codex';cwd=$repo;text='fixture';timeoutMinutes=-1;worktree=$true}
  Assert-Office ($invalid -like 'Choose a whole number*') 'Invalid timer reached worktree creation'
  Assert-Office (!(Act @{action='cancelLaunch';key='invalid'}).ok) 'Accepted an unknown launch'
  $cache[$session].current.task='ONLY_IN_INFORMED'
  foreach ($src in 'codex','claude') {
    foreach ($mode in 'fresh','informed') {
      $reply=Act @{action='review';id=$session;mode=$mode;source=$src;brief=($mode -eq 'fresh');criteria='Inspect parser'}
      Assert-Office $reply.ok "Review failed to launch: $($reply.message)"
      Assert-Office ($launches[0].process.WaitForExit(8000)) 'CLI fixture timed out'
      if ($launches[0].process.ExitCode) { Write-Host ([IO.File]::ReadAllText($launches[0].path+'.err')) }
      # On a busy PC the console helper can outlive the CLI for a moment. The server simply looks again.
      for ($i=0;$i -lt 40 -and !$launches[0].closed;$i++) { Update-Launches $agents; if (!$launches[0].closed) { Start-Sleep -Milliseconds 250 } }
      $view=$launches[0].view
      Assert-Office ($view.status -eq 'Report ready' -and $view.report -match "$src fixture") "Missing $src report: $(ConvertTo-Json $view)"
      Assert-Office (($view.report -match 'includes history') -eq ($mode -eq 'informed')) 'Review context mismatch'
    }
  }
  $null=Run 'codex' $repo '' 'FAKE_FAILURE'
  $null=$launches[0].process.WaitForExit(8000)
  Update-Launches $agents
  $view=$launches[0].view
  Assert-Office ($view.status -eq 'Failed' -and $view.exitCode -eq 3 -and $view.hint -match 'sign-in' -and $view.hint -notmatch 'sample-private') 'Diagnostics redaction failed'
  $reply=Act @{action='hire';source='codex';cwd=$repo;text='QUICK_FIXTURE';brief=$true;timeoutMinutes=5}
  Assert-Office ($launches[0].view.canCancel -and $launches[0].view.timeoutMinutes -eq 5 -and $launches[0].view.deadline) 'Hire timer was dropped'
  Assert-Office ($reply -like 'Launch requested*' -and $launches[0].view.brief) 'Quick hire failed'
  $null=$launches[0].process.WaitForExit(8000)
  Update-Launches @(@{source='codex';id='linked';sessionKey='rollout-12345678-1234-1234-1234-123456789abc'})
  Assert-Office ($launches[0].view.agentId -eq 'linked') 'Launch not linked to exact session'
  Write-Host 'Passed session scope, independent reviews, launch diagnostics and transcript matching.'
  Write-Host 'Passed syntax, worktree, transcripts, scoped broadcast, hooks and request identity checks.'
} finally {
  $resolved = (Resolve-Path -LiteralPath $testHome).Path
  if ($resolved -eq $testHome -and (Split-Path $resolved -Parent) -eq $temp.TrimEnd('\') -and (Split-Path $resolved -Leaf) -match '^agent-office-test-[0-9a-f]{32}$') {
    # A check that is still ending can hold a file. That must not hide why the suite stopped.
    for ($i=0;$i -lt 20 -and (Test-Path -LiteralPath $resolved);$i++) { Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction SilentlyContinue; if (Test-Path -LiteralPath $resolved) { Start-Sleep -Milliseconds 250 } }
  }
}
