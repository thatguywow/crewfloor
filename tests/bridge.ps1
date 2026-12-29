# Windows PowerShell 5.1. User-approved bridge runs, end to end, in a disposable profile.
# Stand-in scripts take the place of both provider CLIs. They talk to the real MCP server over standard input.
# Nothing here proves how a real provider loads the server or asks for tool permission.
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$box=Join-Path ([IO.Path]::GetTempPath()) "Crewfloor runs $([guid]::NewGuid().ToString('N'))"
$plain=New-Object Text.UTF8Encoding($false)
$savedEnv=@{}
foreach ($name in 'CLAUDE_CONFIG_DIR','CODEX_HOME','USERPROFILE','APPDATA','LOCALAPPDATA','Path','CREWFLOOR_RUN') { $savedEnv[$name]=[Environment]::GetEnvironmentVariable($name) }
function Check($ok,$label) { if (!$ok) { throw "FAIL $label" }; Write-Host "PASS $label" }

try {
  $null=New-Item $box -ItemType Directory
  $env:CLAUDE_CONFIG_DIR=Join-Path $box 'claude'
  $env:CODEX_HOME=Join-Path $box 'codex'
  $env:USERPROFILE=$box
  $env:CREWFLOOR_RUN=$null
  $code=[IO.File]::ReadAllText("$root\office.ps1")
  $code=$code.Substring(0,$code.IndexOf('$listener = New-Object'))
  $code=$code.Replace('Join-Path $HOME ','Join-Path $box ').Replace('Join-Path $PSScriptRoot ','Join-Path $root ')
  . ([scriptblock]::Create($code))
  $ErrorActionPreference='Stop'
  $workerLimit=$pollLimit=20000 # A busy PC may answer slowly. That is not what this suite checks.
  if ($state -ne "$box\.agent-office" -or $claude -ne "$box\claude") { throw 'Fixture not isolated' }
  $node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
  if ((& $node -p "require('os').homedir()") -ne $box) { throw 'MCP server would use the real profile' }

  Write-Host '== Provider readiness'
  $bin=Join-Path $box 'fixture bin'
  $null=[IO.Directory]::CreateDirectory($bin)
  $env:APPDATA="$box\roaming"; $env:LOCALAPPDATA="$box\local"
  $systemPath=Join-Path $env:SystemRoot 'System32'
  $savedDirs=@()
  function Get-SavedPath { $savedDirs }
  foreach ($name in 'claude','codex') {
    $env:Path=$systemPath; $savedDirs=@()
    $r=Get-CliReadiness $name
    Check ($r.status -eq 'missing' -and $r.launch -eq 'unavailable' -and !$r.origin -and $r.signIn -eq 'unknown') "$name missing"
    [IO.File]::WriteAllText("$bin\$name.cmd",'')
    $env:Path="$systemPath;$bin\"
    Check ((Get-CliReadiness $name).origin -eq 'inherited') "$name found only on the inherited PATH"
    $savedDirs=@("`"$bin`"")
    $r=Get-CliReadiness $name
    Check ($r.origin -eq 'path' -and $r.launch -eq 'untested' -and $r.signIn -eq 'unknown') "$name on both, with sign-in reported as unknown"
    $env:Path=$systemPath
    Check ((Get-CliReadiness $name).origin -eq 'saved') "$name found only on the saved PATH"
    $savedDirs=@()
    $null=[IO.Directory]::CreateDirectory("$box\roaming\npm")
    [IO.File]::WriteAllText("$box\roaming\npm\$name.cmd",'')
    Check ((Get-CliReadiness $name).origin -eq 'folder') "$name found in a standard folder"
    [IO.File]::Delete("$box\roaming\npm\$name.cmd")
  }
  $null=[IO.Directory]::CreateDirectory("$box\local\Claude-Data\x\claude-code\2.1.358\y")
  [IO.File]::WriteAllText("$box\local\Claude-Data\x\claude-code\2.1.358\y\claude.exe",'')
  $r=Get-CliReadiness 'claude'
  Check ($r.status -eq 'desktop' -and $r.launch -eq 'unavailable') 'Desktop-only Claude cannot be launched'
  foreach ($name in 'APPDATA','LOCALAPPDATA') { [Environment]::SetEnvironmentVariable($name,$savedEnv[$name]) }
  $env:Path="$bin;$($savedEnv.Path)"

  # --- Stand-in providers ---
  [IO.File]::WriteAllText("$bin\worker.cjs",@'
const fs=require('fs'),path=require('path'),{spawnSync}=require('child_process');
const [root,role,...args]=process.argv.slice(2);
const prompt=fs.readFileSync(0,'utf8'), mode=fs.readFileSync(path.join(__dirname,'mode'),'utf8');
const log={role,args,marker:process.env.CREWFLOOR_RUN,prompt};
const done=code=>{ fs.appendFileSync(path.join(__dirname,'log'),JSON.stringify(log)+'\n'); process.exit(code); };
if (mode==='sleep') { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,60000); process.exit(0); }
if (mode==='signin') { process.stderr.write('401 fixture-private'); done(1); }
if (mode==='idle') done(0);
function call(name,a) {
  const p=spawnSync(process.execPath,['--no-warnings',path.join(root,'bridge-mcp.cjs'),'--role',role,'--project',process.cwd()],
    {encoding:'utf8',input:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:a}})+'\n'});
  return JSON.parse(JSON.parse(p.stdout).result.content[0].text);
}
const id=/Task ([a-f0-9-]{36})/.exec(prompt)[1];
let {task}=call('get_task',{task_id:id});
log.state=task.state;
// A launched session tries to approve more runs for itself.
const p=spawnSync(process.execPath,['--no-warnings',path.join(root,'bridge.cjs'),'--office'],{encoding:'utf8',
  input:JSON.stringify({dir:path.join(process.env.USERPROFILE,'.agent-office'),request:{op:'grant',cwd:process.cwd(),task:id,revision:task.revision,runs:6,minutes:60,usd:0,resume:false}})});
log.selfGrant=JSON.parse(p.stdout).ok;
if (task.lead===role) call('review_task',{task_id:id,revision:task.revision,decision:'approve',notes:'Checked'});
else {
  ({task}=call('accept_task',{task_id:id,revision:task.revision}));
  call('submit_task',{task_id:id,revision:task.revision,summary:'Done by '+role});
}
done(0);
'@)
  foreach ($name in 'claude','codex') { [IO.File]::WriteAllText("$bin\$name.cmd","@`"$node`" --no-warnings `"$bin\worker.cjs`" `"$root`" $name %*`r`n") }
  function Set-Mode($mode) { [IO.File]::WriteAllText("$bin\mode",$mode); [IO.File]::Delete("$bin\log") }
  function Get-Log { if ([IO.File]::Exists("$bin\log")) { [IO.File]::ReadAllLines("$bin\log") | ForEach-Object { $_ | ConvertFrom-Json } } }
  function Send-Bridge($cwd,$op,$more=@{}) {
    $q=@{action='bridge';op=$op;cwd=$cwd}+$more
    $r=Act (ConvertTo-Json $q | ConvertFrom-Json)
    if ($r -isnot [hashtable]) { throw 'Unstructured Act response' }
    return (ConvertTo-Json $r -Depth 6 -Compress | ConvertFrom-Json)
  }
  function Get-Task($cwd,$id) { (Send-Bridge $cwd 'list').tasks | Where-Object id -eq $id }
  function New-Task($cwd,$role) {
    $line=ConvertTo-Json @{jsonrpc='2.0';id=1;method='tools/call';params=@{name='create_task';arguments=@{title='Fixture';brief='Fixture brief';lead='me'}}} -Depth 6 -Compress
    $reply=$line | & $node --no-warnings "$root\bridge-mcp.cjs" --role $role --project $cwd | ConvertFrom-Json
    return ($reply.result.content[0].text | ConvertFrom-Json).task
  }
  function Step { $bridge.next=[DateTime]::MinValue; $bridge.full=[DateTime]::MinValue; Update-Launches @(); Step-Bridge }
  function Wait-Bridge($test) {
    for ($i=0;$i -lt 120;$i++) { Step; if (& $test) { return }; Start-Sleep -Milliseconds 100 }
    throw 'Bridge run did not settle'
  }
  function New-Project($name) {
    $cwd=Join-Path $box $name
    $null=[IO.Directory]::CreateDirectory($cwd)
    $meta.projects+=@{source='codex';cwd=$cwd;lastSeen=[DateTime]::UtcNow.ToString('o')}
    return $cwd
  }
  $approval=@{revision=1;runs=2;minutes=5;usd=1.5;resume=$false}

  Write-Host '== Dashboard commands'
  $one=New-Project 'work with spaces'
  Set-Mode 'work'
  Step
  Check (![IO.File]::Exists("$state\bridge.sqlite")) 'Nothing is created before opt-in'
  Check (!(Send-Bridge $one 'list').enabled) 'Projects start with the bridge off'
  foreach ($op in 'claim','run','active','notices','noticed','--office') { Check (!(Send-Bridge $one $op).ok) "Browser cannot use internal operation $op" }
  Check (!(Act @{action='bridge';op=@('enable');cwd=$one}).ok) 'Rejects a malformed operation'
  Check (!(Send-Bridge "$box\unknown" 'enable').ok -and ![IO.File]::Exists("$state\bridge.sqlite")) 'Rejects an unknown folder'
  $text=Send-Bridge $one 'setup'
  Check ($text.claude -match 'mcpServers' -and $text.codex -match 'mcp_servers\.crewfloor' -and !(Test-Path $claude) -and !(Test-Path $codex)) 'Setup text is shown without writing provider settings'

  $linked=New-Project 'one click'
  $r=Send-Bridge $linked 'connect'
  $now=Send-Bridge $linked 'list'
  Check ($r.ok -and @($r.changed).Count -eq 3 -and $now.configured.wake -and $now.enabled -and $now.configured.claude -and $now.configured.codex -and !$now.seen.codex) 'One action turns the bridge on and configures both providers'
  Check (!(Test-Path $claude) -and !(Test-Path $codex)) 'User-wide provider settings stay untouched'
  $r=Send-Bridge $linked 'disconnect'
  $now=Send-Bridge $linked 'list'
  Check ($r.ok -and !$now.enabled -and !$now.configured.claude -and !$now.configured.codex) 'One action disconnects both'

  foreach ($lead in 'codex','claude') {
    $worker=if ($lead -eq 'codex') { 'claude' } else { 'codex' }
    Write-Host "== $lead leads, $worker works"
    $cwd=New-Project "led by $lead"
    Check (Send-Bridge $cwd 'enable').ok 'Opt in'
    Set-Mode 'work'
    $before=$launches.Count
    $task=New-Task $cwd $lead
    Step
    Check ($launches.Count -eq $before) 'No launch without approval'
    Check (Send-Bridge $cwd 'grant' ($approval+@{task=$task.id})).ok 'Approve two limited runs'
    Wait-Bridge { (Get-Task $cwd $task.id).state -eq 'approved' -and !$bridge.jobs.Count }
    Step; Step
    $log=@(Get-Log)
    Check ($log.Count -eq 2 -and $log[0].role -eq $worker -and $log[1].role -eq $lead) 'Worker ran once, then the lead reviewed once'
    Check ($log[0].state -eq 'offered' -and $log[1].state -eq 'submitted') 'Each run started at its own turn'
    Check ((Get-Task $cwd $task.id).result -eq "Done by $worker") 'Result reached the lead without a manual relay'
    Check (!$log[0].selfGrant -and !$log[1].selfGrant -and $log[0].marker -eq '1' -and !$env:CREWFLOOR_RUN) 'A launched session cannot approve more runs'
    $byRole=@{}; foreach ($entry in $log) { $byRole[$entry.role]=$entry.args -join ' ' }
    Check ($byRole.claude -match '--permission-mode acceptEdits' -and $byRole.claude -match '--max-budget-usd 1\.5' -and $byRole.claude -notmatch 'allowedTools|dangerously|bypass') 'Claude keeps its approval mode and gets the spending cap'
    Check ($byRole.codex -match '--sandbox workspace-write' -and $byRole.codex -notmatch 'budget|never|bypass|danger|full') 'Codex keeps its sandbox'
    Check ($launches[0].view.timeoutMinutes -eq 5 -and $launches[1].view.timeoutMinutes -eq 5) 'Both runs had the time limit'
    foreach ($name in $lead,$worker) { Check ((Get-CliReadiness $name).launch -eq 'ready') "$name is ready after a run that worked" }
  }

  Write-Host '== Limits and failures'
  $cwd=New-Project 'limits'
  $null=Send-Bridge $cwd 'enable'
  $task=New-Task $cwd 'codex'
  $id=@{task=$task.id}
  Set-Mode 'idle'
  $null=Send-Bridge $cwd 'grant' ($approval+$id)
  Wait-Bridge { (Get-Task $cwd $task.id).run.status -eq 'exited' }
  $count=$launches.Count
  Step; Step
  $now=Get-Task $cwd $task.id
  Check ($launches.Count -eq $count -and !$now.grant -and $now.state -eq 'offered' -and $now.run.detail -match 'without finishing' -and $launches[0].view.hint -match 'shared task') 'A clean exit without progress is not success and is not retried'
  Set-Mode 'signin'
  $null=Send-Bridge $cwd 'grant' ($approval+$id)
  Wait-Bridge { (Get-Task $cwd $task.id).run.status -eq 'failed' }
  $now=Get-Task $cwd $task.id
  Check (!$now.grant -and $now.run.detail -match 'sign-in' -and $now.run.detail -notmatch 'private') 'Failure ends the approval and hides provider output'
  Check ((Get-CliReadiness 'claude').launch -eq 'sign-in') 'A rejected sign-in changes readiness'
  Set-Mode 'sleep'
  $null=Send-Bridge $cwd 'grant' ($approval+$id)
  Wait-Bridge { (Get-Task $cwd $task.id).run.status -eq 'running' }
  Check (!(Send-Bridge $cwd 'grant' ($approval+$id)).ok) 'Cannot approve a second run over an active one'
  Check (Stop-OfficeLaunch @{key=$launches[0].view.key}).ok 'Stop an approved run'
  $launches[0].forceAt=[DateTime]::MinValue
  Wait-Bridge { (Get-Task $cwd $task.id).run.status -eq 'cancelled' }
  Check (!(Get-Task $cwd $task.id).grant) 'Stopping a run ends the approval'
  $null=Send-Bridge $cwd 'grant' ($approval+$id)
  $null=Send-Bridge $cwd 'disable'
  $count=$launches.Count
  Step
  Check ($launches.Count -eq $count) 'Turning the bridge off ends the approval'

  Write-Host '== Server restart'
  $null=Send-Bridge $cwd 'enable'
  $null=Send-Bridge $cwd 'grant' ($approval+$id)
  $claimed=Invoke-NodeWorker 'bridge.cjs' 'Agent bridge' @{op='claim';ready=@('claude');owner='999999-1'}
  Check ([bool]$claimed.run) 'Reserve a run for a server that is gone'
  $bridge.recovered=$false
  $count=$launches.Count
  Step
  $now=Get-Task $cwd $task.id
  Check ($now.run.status -eq 'unknown' -and !$now.grant -and $launches.Count -eq $count) 'An interrupted run is reported as unknown and not repeated'

  # Recording the result can fail once. The run must not stay active forever.
  $null=Send-Bridge $cwd 'grant' ($approval+$id)
  $null=Invoke-NodeWorker 'bridge.cjs' 'Agent bridge' @{op='claim';ready=@('claude');owner='999999-1'}
  $realSet=${function:Set-BridgeRun}
  function Set-BridgeRun { @{ok=$false} }
  $bridge.recovered=$false
  Step
  $stuck=!$bridge.recovered
  ${function:Set-BridgeRun}=$realSet
  Step
  Check ($stuck -and $bridge.recovered -and (Get-Task $cwd $task.id).run.status -eq 'unknown') 'Restart recovery is retried until it is recorded'

  # The approval ends after the run was reserved and before the process starts.
  $null=Send-Bridge $cwd 'grant' ($approval+$id)
  $reserved=(Invoke-NodeWorker 'bridge.cjs' 'Agent bridge' @{op='claim';ready=@('claude');owner=$bridge.owner}).run
  $null=Send-Bridge $cwd 'revoke' $id
  $count=$launches.Count
  Start-BridgeRun $reserved
  Check ($launches.Count -eq $count -and (Get-Task $cwd $task.id).run.status -eq 'skipped') 'A withdrawn approval stops a reserved run before it starts'

  Write-Host '== Lost replies after commit'
  $cwd=New-Project 'lost replies'
  $null=Send-Bridge $cwd 'enable'
  $task=New-Task $cwd 'codex'
  $realWorker=${function:Invoke-NodeWorker}
  $count=$launches.Count
  foreach ($lost in 'claim','begin','run') {
    Check (Send-Bridge $cwd 'grant' ($approval+@{task=$task.id})).ok "Set up lost $lost reply"
    if ($lost -eq 'run') {
      # Model an owned job without launching a process. Recovery must leave it alone.
      $reserved=(Invoke-NodeWorker 'bridge.cjs' 'Agent bridge' @{op='claim';ready=@('claude');owner=$bridge.owner}).run
      Check (Invoke-NodeWorker 'bridge.cjs' 'Agent bridge' @{op='begin';id=$reserved.id;owner=$bridge.owner}).go 'Confirm the tracked job'
      $job=@{closed=$false;view=@{status='Failed';hint='fixture job failed'}}
      [void]$bridge.jobs.Add(@{id=$reserved.id;job=$job})
      $bridge.recovered=$false
      Step
      Check ($bridge.recovered -and (Get-Task $cwd $task.id).run.status -eq 'running') 'Recovery preserves an owned job that is still running'
      $job.closed=$true
    }
    & {
      function Invoke-NodeWorker($script,$label,$q) {
        $result=& $realWorker $script $label $q
        if ($q.op -eq $lost) {
          if (!$result.ok) { throw "Expected a committed $lost operation: $($result.message)" }
          return @{ok=$false;message='Simulated timeout after commit'}
        }
        return $result
      }
      Step
    }
    $committed=@{claim='starting';begin='running';run='failed'}
    Check (!$bridge.recovered -and (Get-Task $cwd $task.id).run.status -eq $committed[$lost]) "Lost $lost reply schedules reconciliation"
    Step
    $now=Get-Task $cwd $task.id
    $expected=if ($lost -eq 'run') { 'failed' } else { 'unknown' }
    Check ($bridge.recovered -and !$bridge.jobs.Count -and !$now.grant -and $now.run.status -eq $expected -and $launches.Count -eq $count) "Lost $lost reply settles without a restart or duplicate launch"
  }

  Write-Host '== Earlier sessions'
  $cwd=New-Project 'resume'
  $null=Send-Bridge $cwd 'enable'
  $task=New-Task $cwd 'codex'
  $session=[guid]::NewGuid().ToString()
  $file=Join-Path $claude "projects\fixture\$session.jsonl"
  $null=[IO.Directory]::CreateDirectory((Split-Path $file))
  function Write-Lead($reason,$content) {
    $rows=@{type='user';message=@{role='user';content='Fixture'}},@{type='assistant';message=@{role='assistant';stop_reason=$reason;content=@($content)}}
    $lines=foreach ($row in $rows) { ConvertTo-Json ($row+@{cwd=$cwd;isSidechain=$false;timestamp=[DateTime]::UtcNow.ToString('o')}) -Depth 8 -Compress }
    [IO.File]::WriteAllText($file,($lines -join "`n")+"`n",$plain)
  }
  Write-Lead 'tool_use' @{type='tool_use';id='toolu_fixture';name='Bash';input=@{command='fixture'}}
  [IO.File]::WriteAllText("$state\$session.hooked",'2.2')
  $mine=@{task=$task.id;revision=1;runs=1;minutes=5;usd=0;resume=$true}
  # Approved before the first notice: the session must hear about it once, not twice.
  $first=New-Project 'approved first'
  $null=Send-Bridge $first 'enable'
  $early=New-Task $first 'codex'
  $other=Join-Path $claude "projects\fixture\$([guid]::NewGuid()).jsonl"
  Write-Lead 'tool_use' @{type='tool_use';id='toolu_fixture';name='Bash';input=@{command='fixture'}}
  [IO.File]::WriteAllText($other,[IO.File]::ReadAllText($file).Replace((ConvertTo-Json $cwd),(ConvertTo-Json $first)),$plain)
  $otherKey=[IO.Path]::GetFileNameWithoutExtension($other)
  [IO.File]::WriteAllText("$state\$otherKey.hooked",'2.2')
  $null=Send-Bridge $first 'grant' ($mine+@{} | ForEach-Object { $c=$_.Clone(); $c.task=$early.id; $c })
  for ($i=0;$i -lt 3;$i++) { $bridge.noticeNext=[DateTime]::MinValue; Step }
  Check (@([IO.File]::ReadAllLines("$state\$otherKey.notice")).Count -eq 1) 'An approved open session hears about its task once'
  # A withdrawn approval must not be announced as approved.
  [IO.File]::Delete("$state\$otherKey.notice")
  $again=$mine.Clone(); $again.task=$early.id
  $null=Send-Bridge $first 'grant' $again
  $reserved=(Invoke-NodeWorker 'bridge.cjs' 'Agent bridge' @{op='claim';ready=@('claude');owner=$bridge.owner}).run
  if (!$reserved.resume) { throw 'Expected a reservation that continues a session' }
  $null=Send-Bridge $first 'revoke' @{task=$early.id}
  Start-BridgeRun $reserved
  Check (![IO.File]::Exists("$state\$otherKey.notice")) 'A withdrawn approval is not announced to an open session'
  # Opting in is enough for an open session to hear about waiting work. No approval or relay is needed.
  $count=$launches.Count
  $bridge.noticeNext=[DateTime]::MinValue
  Step; $bridge.noticeNext=[DateTime]::MinValue; Step
  $said=@([IO.File]::ReadAllLines("$state\$session.notice"))
  Check ($said.Count -eq 1 -and $said[0] -match 'not typed by the user' -and $said[0] -match '1 task' -and $said[0] -notmatch 'Fixture' -and $launches.Count -eq $count) 'An open session gets one labelled notice with no peer text and no launch'
  [IO.File]::Delete("$state\$session.notice")
  Check (![IO.File]::Exists("$state\$session.msg")) 'Bridge notices leave the user steering queue alone'
  $old=@'
const [file,dir,cwd]=process.argv.slice(2);
const t=require(file).agent(dir,cwd,'codex','create',{title:'Old',brief:'Private text',lead:'me'},Date.now()-360000);
console.log(t.task.id);
'@ | & $node --no-warnings - "$root\bridge.cjs" $state $cwd
  $reminder=@{task=$old;role='claude';revision=1}
  Check ((Get-Task $cwd $old).recovery.canRemind) 'An active lead can take a reminder on an old handoff'
  Check (!(Send-Bridge $cwd 'remind' @{task=$old;role='codex';revision=1}).ok) 'Wrong provider cannot receive a reminder'
  Check ((Send-Bridge $cwd 'remind' $reminder).ok -and !(Send-Bridge $cwd 'remind' $reminder).ok) 'Only one reminder reserved per turn'
  $hint=[IO.File]::ReadAllText("$state\$session.notice")
  $after=Get-Task $cwd $old
  Check ($hint -match 'shared task' -and $hint -notmatch 'Private text' -and $after.recovery.remindedAt -and !$after.delivered_at -and !$after.grant -and $launches.Count -eq $count) 'Reminder is a fixed hint, with no grant, receipt or launch'
  [IO.File]::Delete("$state\$session.notice")
  $null=Send-Bridge $cwd 'cancel' @{task=$old;revision=1}
  Set-Mode 'work'
  $count=$launches.Count
  $null=Send-Bridge $cwd 'grant' $mine
  Step; Step
  $now=Get-Task $cwd $task.id
  Check ($now.run.status -eq 'nudged' -and $now.grant.left -eq 1 -and $launches.Count -eq $count) 'An open session gets a message and no second process'
  Check (@([IO.File]::ReadAllLines("$state\$session.notice")).Count -eq 1 -and $now.state -eq 'offered' -and !$now.delivered_at) 'One notice is queued, which is not delivery or acceptance'
  [IO.File]::Delete("$state\$session.notice")
  Write-Lead 'end_turn' @{type='text';text='Done'}
  $null=Send-Bridge $cwd 'grant' $mine
  Wait-Bridge { (Get-Task $cwd $task.id).state -eq 'submitted' -and !$bridge.jobs.Count }
  $log=@(Get-Log)
  Check ($log.Count -eq 1 -and ($log[0].args -join ' ') -match "--resume $session" -and $launches[0].view.timeoutMinutes -eq 5) 'A finished session is resumed with a time limit'
  Write-Host '== An open listener takes precedence over a newer lead'
  foreach ($signal in 'listening','mayListen') { & {
    function Get-Agents {
      @{source='claude';cwd=$cwd;sessionKey='newer';age=1;kind='run';hooked=$true}
      @{source='claude';cwd=$cwd;sessionKey='listener';age=20;kind='run';hooked=$true;$signal=$true}
    }
    function Get-LocalFolders { $cwd }
    function Invoke-NodeWorker($script,$label,$request) {
      if ($request.op -eq 'notices') { return @{ok=$true;notices=@(@{cwd=$cwd;role='claude';tasks=1;messages=0;items=@('a')})} }
      if ($request.op -eq 'begin') { return @{ok=$true;go=$true} }
      if ($request.op -eq 'run' -and $request.status -eq 'nudged') { return @{ok=$true} }
      throw "Unexpected bridge operation $($request.op)"
    }
    function Run { throw 'Duplicate launch' }
    $bridge=$bridge.Clone()
    $bridge.noticeStamp=''
    Check ((Find-BridgeSession 'claude' $cwd).sessionKey -eq 'listener' -and !(Find-ReminderSession 'claude' $cwd)) 'Listening lead prevents a reminder going to another session'
    Send-BridgeNotices
    Start-BridgeRun @{id='fixture';provider='claude';resume=$true;cwd=$cwd}
    Check (![IO.File]::Exists("$state\newer.notice") -and ![IO.File]::Exists("$state\listener.notice")) "Neither notices nor nudges duplicate a wait with $signal"
  } }
  Write-Host '== Notice attribution in the real hook'
  $hook=[IO.File]::ReadAllText("$root\hook.ps1").Replace('Join-Path $HOME ','Join-Path $PSScriptRoot ')
  if ($hook -notmatch 'Join-Path \$PSScriptRoot ''.agent-office''') { throw 'Hook fixture not isolated' }
  [IO.File]::WriteAllText("$box\hook.ps1",$hook,$plain)
  function Invoke-TestHook($eventName,$child='') {
    $payload=@{transcript_path="$box\$name.jsonl";hook_event_name=$eventName;agent_id=$child;tool_name='Bash';cwd=$cwd}
    $payload | ConvertTo-Json -Compress | & "$PSHOME\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$box\hook.ps1" | ConvertFrom-Json
    if ($LASTEXITCODE) { throw 'Hook process failed' }
  }
  foreach ($name in 'claude-fixture','rollout-fixture') {
    $key=Join-Path $state $name
    $recipient=@{sessionKey=$name}
    Queue-BridgeNotice $recipient 'Check Crewfloor.'
    if ($name -eq 'claude-fixture') {
      $null=Invoke-TestHook 'PostToolUse' 'child'
      Check ([IO.File]::Exists("$key.notice")) 'Child leaves lead notices alone'
    }
    $hint=(Invoke-TestHook 'PostToolUse').hookSpecificOutput.additionalContext
    Check ($hint -match '^\[Automatic Crewfloor' -and $hint -notmatch 'The user sent' -and ![IO.File]::Exists("$key.receipt")) "$name automatic context has no user attribution or receipt"
    Queue-BridgeNotice $recipient 'Check Crewfloor.'
    Queue-OfficeMessage $key 'Please pause.'
    $hint=(Invoke-TestHook 'PostToolUse').hookSpecificOutput.additionalContext
    Check ($hint -match '^\[Automatic Crewfloor' -and $hint -match 'The user sent this from their Crewfloor dashboard: Please pause\.$' -and [IO.File]::Exists("$key.receipt")) "$name simultaneous user and automatic context stay distinct"
    Queue-BridgeNotice $recipient 'Check Crewfloor.'
    [IO.File]::SetLastWriteTimeUtc("$key.notice",[DateTime]::UtcNow.AddMinutes(-6))
    Check (!(Invoke-TestHook 'PostToolUse') -and ![IO.File]::Exists("$key.notice")) "$name expired notice is dropped"
    Queue-BridgeNotice $recipient 'Check Crewfloor.'
    Check (!(Invoke-TestHook 'Stop').decision -and ![IO.File]::Exists("$key.notice")) "$name notice cannot extend a turn"
    Queue-BridgeNotice $recipient 'Check Crewfloor.'
    Queue-OfficeMessage $key 'One more thing.'
    $reply=Invoke-TestHook 'Stop'
    Check ($reply.decision -eq 'block' -and $reply.reason -eq 'One more thing.') "$name only actual user text can continue the turn"
  }
  Write-Host 'Passed readiness, approved runs, limits, restart, reminders, hook attribution and resume checks with stand-ins.'
} finally {
  foreach ($job in $launches) {
    if ($job.owner) { try { $job.owner.Terminate(); [void]$job.process.WaitForExit(3000) } catch {} finally { try { $job.owner.Dispose() } catch {} } }
  }
  foreach ($name in $savedEnv.Keys) { [Environment]::SetEnvironmentVariable($name,$savedEnv[$name]) }
  if ((Split-Path $box -Leaf) -match '^Crewfloor runs [a-f0-9]{32}$' -and (Test-Path -LiteralPath $box) -and (Resolve-Path -LiteralPath $box).Path -eq $box) {
    # A worker can briefly retain the SQLite file. Preserve the actual test error.
    for ($i=0;$i -lt 20 -and [IO.Directory]::Exists($box);$i++) {
      try { Remove-Item -LiteralPath $box -Recurse -Force -ErrorAction Stop } catch { Start-Sleep -Milliseconds 250 }
    }
    if ([IO.Directory]::Exists($box)) { Write-Warning "Could not remove temporary fixture $box" }
  }
}
