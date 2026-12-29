# Windows PowerShell 5.1. Listening and reason states from synthetic sessions in a disposable profile.
# Listening rows come from the bridge's own functions. No provider or MCP client starts here.
# Row shapes for a backgrounded Claude call and for Codex tool names are assumptions, not captured evidence.
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$box=Join-Path ([IO.Path]::GetTempPath()) "CrewfloorStatus-$([guid]::NewGuid().ToString('N'))"
$plain=New-Object Text.UTF8Encoding($false)
$savedEnv=@{}
foreach ($name in 'CLAUDE_CONFIG_DIR','CODEX_HOME','USERPROFILE','CREWFLOOR_RUN') { $savedEnv[$name]=[Environment]::GetEnvironmentVariable($name) }
$passed=0
function Check($ok,$label) { if (!$ok) { throw "FAIL $label" }; $script:passed++; Write-Host "PASS $label" }

# --- Claude rows ---
function New-Row($type,$message,$ago=0,$more=@{}) {
  $row=@{type=$type;cwd=$cwd;isSidechain=$false;uuid=[guid]::NewGuid().ToString();timestamp=[DateTime]::UtcNow.AddSeconds(-$ago).ToString('o')}
  if ($message) { $row.message=$message }
  foreach ($key in $more.Keys) { $row[$key]=$more[$key] }
  return $row
}
function New-Prompt($text='Fixture task') { New-Row 'user' @{role='user';content=$text} }
function New-Call($tool,$id,$ago=0) {
  New-Row 'assistant' @{role='assistant';stop_reason='tool_use';content=@(@{type='tool_use';id=$id;name=$tool;input=@{}})} $ago
}
function New-Result($id,$text,$failed=$false) {
  New-Row 'user' @{role='user';content=@(@{type='tool_result';tool_use_id=$id;is_error=$failed;content=@(@{type='text';text=$text})})}
}
function New-Reply($text='Done') { New-Row 'assistant' @{role='assistant';stop_reason='end_turn';content=@(@{type='text';text=$text})} }
$answer='{"ok":true,"arrived":true,"messages":[{"body":"The build now runs in the background."}]}'
$moved='The call was moved to the background and keeps running.'
$wait='mcp__crewfloor__wait'

# --- Codex rows ---
function New-CodexRow($payload,$ago=0) { @{type='response_item';timestamp=[DateTime]::UtcNow.AddSeconds(-$ago).ToString('o');payload=$payload} }
function New-CodexHead($more=@{}) { New-CodexRow (@{id=[guid]::NewGuid().ToString();cwd=$cwd}+$more) }
function New-CodexCall($id,$name,$more=@{},$ago=0) { New-CodexRow (@{type='function_call';call_id=$id;name=$name;arguments='{}'}+$more) $ago }
function New-CodexOutput($id,$text) { New-CodexRow @{type='function_call_output';call_id=$id;output=$text} }

function Save-Rows($path,$rows,$ago=0) {
  $null=[IO.Directory]::CreateDirectory((Split-Path $path))
  $lines=foreach ($row in $rows) { ConvertTo-Json $row -Depth 10 -Compress }
  [IO.File]::WriteAllText($path,(($lines -join "`n")+"`n"),$plain)
  [IO.File]::SetLastWriteTimeUtc($path,[DateTime]::UtcNow.AddSeconds(-$ago))
  $cache.Remove($path) # A new fixture, not a session that grew.
}
function Add-Rows($path,$rows) {
  $lines=foreach ($row in $rows) { ConvertTo-Json $row -Depth 10 -Compress }
  [IO.File]::AppendAllText($path,(($lines -join "`n")+"`n"),$plain)
}
function New-ClaudePath { Join-Path $claude "projects\fixture\$([guid]::NewGuid()).jsonl" }
function New-CodexPath { Join-Path $codex "sessions\rollout-$([guid]::NewGuid()).jsonl" }
function Get-Card($path) { Get-Agents | Where-Object { $_.id -eq $path } }
function Test-Listening($path) { $card=Get-Card $path; if (!$card) { throw 'Session not listed' }; $card.listening -eq $true }
function Test-Awaiting($path) { $card=Get-Card $path; if (!$card.listening) { throw 'Expected a listening session' }; $card.awaiting -eq $true }
function Set-Mark($path,$suffix,$text) { [IO.File]::WriteAllText("$state\$([IO.Path]::GetFileNameWithoutExtension($path)).$suffix",$text) }
function Clear-Sessions { foreach ($dir in $claude,$codex) { if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force } } }
function New-Folder($name) { $path=Join-Path $box $name; $null=[IO.Directory]::CreateDirectory($path); return $path }
function Set-Row($folder,$role,$ms) {
  & $node --no-warnings "$box\row.cjs" $root $state $folder $role $ms
  if ($LASTEXITCODE) { throw 'Could not write the listening row' }
}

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
  if ($state -ne "$box\.agent-office" -or $claude -ne "$box\claude" -or $codex -ne "$box\codex") { throw 'Fixture not isolated' }
  $node=Find-Node
  if (!$node) { throw 'These checks need Node 24' }
  [IO.File]::WriteAllText("$box\row.cjs",@'
const [root,dir,cwd,role,ms]=process.argv.slice(2);
const {agent,office}=require(require('path').join(root,'bridge.cjs'));
office(dir,{op:'enable',cwd});
agent(dir,cwd,role,'listen',{until:+ms?Date.now()+Number(ms):0});
'@)
  $workers=0
  $realWorker=${function:Invoke-NodeWorker}
  function Invoke-NodeWorker($script,$label,$q) { $script:workers++; & $realWorker $script $label $q }

  $cwd=New-Folder 'one\client'
  $one=$cwd
  $two=New-Folder 'two\client'

  Write-Host '== Without the bridge'
  $plainLead=New-ClaudePath
  Save-Rows $plainLead (New-Prompt),(New-Call 'Bash' 'b1')
  $codexLead=New-CodexPath
  Save-Rows $codexLead (New-CodexHead),(New-CodexCall 'c1' 'wait')
  1..3 | ForEach-Object { $null=Get-Agents }
  Check ($workers -eq 0 -and !(Test-Listening $plainLead) -and !(Test-Listening $codexLead)) 'No wait call means no Node worker'
  Check (!(Get-Card $plainLead).ContainsKey('waits') -and !(Get-Card $plainLead).ContainsKey('apiError') -and !(Get-Card $plainLead).ContainsKey('atWait')) 'Internal fields stay out of the state'
  Save-Rows $plainLead (New-Prompt),(New-Call $wait 'w0')
  Check (!(Test-Listening $plainLead) -and $workers -eq 0) 'A wait call without a store is not listening and starts no worker'

  Write-Host '== Claude'
  Clear-Sessions
  $lead=New-ClaudePath
  Set-Row $one 'claude' 120000
  Save-Rows $lead (New-Prompt),(New-Call $wait 'w1')
  $workers=0
  $card=Get-Card $lead
  Check ($card.listening -and $card.awaiting -and $card.kind -eq 'type' -and $card.reason -eq '') 'Foreground wait listens, awaits and keeps its kind'
  1..5 | ForEach-Object { $null=Get-Agents }
  Check ($workers -eq 1) 'Repeated polls share one worker'
  Set-Row $one 'claude' 120000
  1..3 | ForEach-Object { $null=Get-Agents }
  Check ($workers -eq 2) 'A store change starts one more'
  $bridgeSeen[(Get-FolderKey $one)].next=[DateTime]::MinValue
  1..3 | ForEach-Object { $null=Get-Agents }
  Check ($workers -eq 3) 'A result that is due is read again once'
  [IO.File]::SetLastWriteTimeUtc($lead,[DateTime]::UtcNow.AddMinutes(-5))
  $card=Get-Card $lead
  Check ($card.kind -eq 'quiet' -and $card.listening -and $card.awaiting) 'A long foreground wait goes quiet and still awaits'

  Add-Rows $lead (New-Result 'w1' $moved)
  Check (!(Test-Awaiting $lead)) 'A wait moved to the background leaves the turn open for other work'
  Add-Rows $lead (New-Reply)
  $card=Get-Card $lead
  Check ($card.kind -eq 'done' -and $card.reason -eq 'finished' -and $card.listening -and $card.awaiting) 'A backgrounded wait awaits after the turn ended'
  Add-Rows $lead (New-Prompt 'Other work')
  Check (!(Test-Awaiting $lead)) 'A new prompt after a backgrounded wait is other work'
  Add-Rows $lead (New-Call 'Edit' 'b2')
  $card=Get-Card $lead
  Check ($card.listening -and !$card.awaiting -and $card.kind -eq 'type') 'An edit after a backgrounded wait still listens but does not await'
  Add-Rows $lead (New-Result 'b2' 'ok'),(New-Reply)
  Check (Test-Awaiting $lead) 'The end of that turn awaits again'
  foreach ($part in 1..2) { Add-Rows $lead (1..3 | ForEach-Object { New-Result "f$_" ('x'*70000) }); $null=Get-Agents }
  Check (Test-Listening $lead) 'An open wait survives scrolling out of the part that is read'
  $known=$cache[$lead]
  $cache.Remove($lead)
  Check (!(Test-Listening $lead)) 'A restarted server that cannot see the call does not guess'
  $cache[$lead]=$known
  Add-Rows $lead (New-Prompt '<task-notification><task-id>t1</task-id><tool-use-id>w1</tool-use-id><status>completed</status></task-notification>')
  Check (!(Test-Listening $lead)) 'The end notification clears the wait'
  Add-Rows $lead (New-Call $wait 'w2')
  Check (Test-Listening $lead) 'A new wait listens again'
  Add-Rows $lead (New-Result 'w2' $answer),(New-Call 'Bash' 'b3')
  Check (!(Test-Listening $lead)) 'A returned wait does not listen, even if its text mentions the background'
  Save-Rows $lead (New-Prompt),(New-Call $wait 'w3'),(New-Result 'w3' $moved),(New-Call $wait 'w4'),(New-Result 'w4' 'This session is already waiting.' $true)
  Check (Test-Listening $lead) 'A refused second wait does not end the first'
  Save-Rows $lead (New-Prompt),(New-Call $wait 'w5' 1900)
  Check (!(Test-Listening $lead)) 'A call older than any wait can last is ignored'

  Save-Rows $lead (New-Prompt),(New-Call $wait 'w6'),(New-Call 'Bash' 'b4')
  Check (!(Test-Awaiting $lead)) 'A parallel tool call is other work'
  Add-Rows $lead (New-Result 'b4' 'ok')
  Check (Test-Awaiting $lead) 'Only the wait is left after the parallel call returned'
  Set-Mark $lead 'wait' $wait
  Check (!(Test-Awaiting $lead)) 'A wait that needs permission is not awaiting'
  [IO.File]::Delete("$state\$([IO.Path]::GetFileNameWithoutExtension($lead)).wait")
  function New-Notice($ids) { New-Prompt (($ids | ForEach-Object { "<task-notification><tool-use-id>$_</tool-use-id><status>completed</status></task-notification>" }) -join "`n") }
  Save-Rows $lead (New-Prompt),(New-Call $wait 'w7'),(New-Result 'w7' $moved),(New-Reply)
  $before=Test-Listening $lead
  Add-Rows $lead (New-Notice 'other','w7')
  Check ($before -and !(Test-Listening $lead)) 'The second notification in one row also ends its wait'
  # The shape Claude Code 2.1.358 writes: a queue row that names the client's task and not the call.
  function New-QueueRow($operation,$when) {
    @{type='queue-operation';operation=$operation;sessionId='fixture';timestamp=$when.ToString('o')
      content="<task-notification>`n<task-id>kfixture1</task-id>`n<status>completed</status>`n<summary>MCP task kfixture1 (crewfloor/wait) completed.</summary>`n<result>fixture</result>`n</task-notification>"}
  }
  $realMove='MCP tool "crewfloor/wait" was moved to the background as task kfixture1. It keeps running.'
  Save-Rows $lead (New-Prompt),(New-Call $wait 'r1'),(New-Result 'r1' $realMove),(New-Reply)
  $before=Test-Listening $lead
  $queued=[DateTime]::UtcNow
  Add-Rows $lead (New-QueueRow 'enqueue' $queued)
  Check ($before -and !(Test-Listening $lead)) 'The real end notice clears the wait although it names no call'
  Start-Sleep -Milliseconds 30
  Add-Rows $lead (New-Call $wait 'r2'),(New-Result 'r2' $realMove),(New-QueueRow 'remove' ([DateTime]::UtcNow.AddSeconds(1)))
  Check (Test-Listening $lead) 'A notice delivered late does not end a newer wait'
  Save-Rows $lead (New-Prompt),(New-Call $wait 'w8'),(New-Result 'w8' $moved),(New-Reply)
  $before=Test-Listening $lead
  Add-Rows $lead (@(New-Notice 'w8')+(1..5 | ForEach-Object { New-Result "g$_" ('x'*70000) }))
  Check ($before -and !(Test-Listening $lead)) 'An unread stretch between polls drops the carried wait'

  Write-Host '== Which session'
  Clear-Sessions
  $first=New-ClaudePath; $second=New-ClaudePath
  Save-Rows $first (New-Prompt),(New-Call $wait 'a1' 60)
  Save-Rows $second (New-Prompt),(New-Call $wait 'a2' 20)
  $cards=@(Get-Card $first)+@(Get-Card $second)
  Check (!@($cards | Where-Object { $_.listening -or $_.awaiting }).Count -and @($cards | Where-Object { $_.mayListen }).Count -eq 2) 'Two leads with an open wait are not guessed between, and both may listen'
  Add-Rows $second (New-Result 'a2' $answer)
  Check ((Test-Awaiting $first) -and !(Get-Card $first).mayListen -and !(Test-Listening $second)) 'Once one wait returned, the other lead listens'
  $below=New-Folder 'one\client\src\deep'
  Remove-Item -LiteralPath $first
  $cwd=$below
  Save-Rows $second (New-Prompt),(New-Call $wait 'a7')
  $cwd=$one
  $workers=0
  $before=$meta.projects
  $meta.projects=@(@{source='claude';cwd=$one;lastSeen=''})
  1..3 | ForEach-Object { $null=Get-Agents }
  Check ((Test-Listening $second) -and $workers -eq 1) 'A session in a subfolder uses the nearest connected folder'
  Save-Rows $first (New-Prompt),(New-Call $wait 'a8')
  Check ((Get-Card $first).mayListen -and (Get-Card $second).mayListen) 'A lead in the folder and one below it share the same row'
  $meta.projects=$before
  Clear-Sessions
  $lead=New-ClaudePath
  $child=Join-Path (Split-Path $lead) "$([IO.Path]::GetFileNameWithoutExtension($lead))\subagents\agent-a1b2c3d4e5f60718.jsonl"
  Save-Rows $lead (New-Prompt),(New-Call 'Agent' 'a3')
  Save-Rows $child (New-Prompt),(New-Call $wait 'a4')
  $workers=0
  $null=Get-Agents
  Check ((Get-Card $child).sub -and !(Test-Listening $child) -and !(Test-Listening $lead) -and $workers -eq 0) 'A Claude subagent never listens'
  Save-Rows $lead (New-Prompt),(New-Call $wait 'a5')
  $elsewhere=New-ClaudePath
  $cwd=$two
  Save-Rows $elsewhere (New-Prompt),(New-Call $wait 'a6')
  $cwd=$one
  Check ((Test-Listening $lead) -and !(Test-Listening $elsewhere)) 'The same folder name elsewhere does not listen'

  Write-Host '== Codex'
  Clear-Sessions
  $lead=New-CodexPath
  Save-Rows $lead (New-CodexHead),(New-CodexCall 'c1' $wait)
  Check (!(Test-Listening $lead)) 'A Claude row does not make Codex listen'
  Set-Row $one 'codex' 120000
  Check (Test-Awaiting $lead) 'Codex wait with the full tool name awaits'
  Save-Rows $lead (New-CodexHead),(New-CodexCall 'c2' 'wait' @{namespace='mcp__crewfloor__'})
  Check (Test-Listening $lead) 'Codex wait with a namespace'
  Save-Rows $lead (New-CodexHead),(New-CodexRow @{type='custom_tool_call';call_id='c3';name='exec';input='await tools.mcp__crewfloor__wait({})'})
  Check (Test-Awaiting $lead) 'Codex wait inside an exec script'
  Add-Rows $lead (New-CodexOutput 'c3' 'Script running with cell ID 4')
  Check (!(Test-Awaiting $lead)) 'A yielded exec cell keeps listening and leaves the turn open'
  Add-Rows $lead (New-CodexRow @{type='task_complete'})
  Check (Test-Awaiting $lead) 'The end of that Codex turn awaits'
  Add-Rows $lead (New-CodexCall 'c31' 'wait'),(New-CodexOutput 'c31' $answer)
  Check (!(Test-Listening $lead)) 'An answer under a later call ends the Codex wait'
  foreach ($mention in @{name='exec';input='await tools.exec_command({cmd:"rg tools.mcp__crewfloor__wait( ."})'},
      @{name='exec';input="// don't call tools.mcp__crewfloor__wait(`ntext('x')"},
      @{name='apply_patch';input="*** Update File: a.js`n+await tools.mcp__crewfloor__wait({})"}) {
    Save-Rows $lead (New-CodexHead),(New-CodexRow (@{type='custom_tool_call';call_id='c32'}+$mention))
    Check (!(Test-Listening $lead)) "Text that mentions the call is not a wait [$($mention.name)]"
  }
  # Codex can run a wait it saved earlier. The call then has no name in the transcript.
  $saved=@{type='custom_tool_call';name='exec';input="// @exec: {`"yield_time_ms`": 1530000}`nawait eval(load('listen'))()"}
  Save-Rows $lead (New-CodexHead),(New-CodexRow ($saved+@{call_id='h1'}))
  Check (Test-Awaiting $lead) 'A saved Codex wait awaits when the store confirms it'
  [IO.File]::SetLastWriteTimeUtc($lead,[DateTime]::UtcNow.AddMinutes(-15))
  $card=Get-Card $lead
  Check ($card.kind -eq 'quiet' -and $card.awaiting -and $card.now -eq 'Waiting for the other agent') 'A long saved wait is shown as waiting, not as quiet'
  Set-Row $one 'codex' 0
  Check (!(Test-Listening $lead)) 'Without a live row a saved script proves nothing'
  Set-Row $one 'codex' 120000
  $rival=New-CodexPath
  Save-Rows $rival (New-CodexHead),(New-CodexRow ($saved+@{call_id='h2'}))
  Save-Rows $lead (New-CodexHead),(New-CodexRow ($saved+@{call_id='h1'}))
  Check (!(Test-Listening $lead) -and !(Test-Listening $rival)) 'Two unnamed scripts are not told apart'
  Save-Rows $rival (New-CodexHead),(New-CodexCall 'h3' $wait)
  Check ((Test-Listening $rival) -and !(Test-Listening $lead)) 'A visible wait wins over an unnamed script'
  [IO.File]::Delete($rival)
  Add-Rows $lead (New-CodexRow @{type='custom_tool_call_output';call_id='h1';output=$answer})
  Check (!(Test-Listening $lead)) 'A returned saved wait does not listen'
  Save-Rows $lead (New-CodexHead),(New-CodexRow @{type='custom_tool_call';call_id='h4';name='exec';input='const r=await tools.exec_command({cmd:"npm test"}); text(r)'})
  Check (!(Test-Listening $lead)) 'A script that names another tool is ordinary work'
  Save-Rows $lead (New-CodexHead),(New-CodexCall 'c4' 'mcp__other__wait'),(New-CodexCall 'c5' 'mcp__crewfloor__check')
  Check (!(Test-Listening $lead)) 'Other tools are not a wait'
  Save-Rows $lead (New-CodexHead),(New-CodexCall 'c6' $wait)
  $before=Test-Listening $lead
  Add-Rows $lead (New-CodexOutput 'c6' $answer)
  Check ($before -and !(Test-Listening $lead)) 'A returned Codex wait does not listen'
  Save-Rows $lead (New-CodexHead),(New-CodexCall 'c7' $wait)
  $null=Get-Agents
  Add-Rows $lead (New-CodexRow @{type='turn_aborted'})
  $card=Get-Card $lead
  Check (!$card.listening -and $card.kind -eq 'done' -and $card.reason -eq 'stopped') 'An aborted Codex turn does not listen'
  Save-Rows $lead (New-CodexHead @{source=@{subagent=@{thread_spawn=@{agent_nickname='Birch'}}}}),(New-CodexCall 'c8' $wait)
  Check ((Get-Card $lead).sub -and !(Test-Listening $lead)) 'A Codex subagent never listens'
  Save-Rows $lead (New-CodexHead),(New-CodexCall 'd1' $wait)
  $second=$lead

  Write-Host '== End of listening'
  Set-Row $one 'codex' 0
  Check (!(Test-Listening $second)) 'Clearing the row ends listening at the next poll'
  Set-Row $one 'codex' 3000
  Check (Test-Listening $second) 'Short row listens'
  Start-Sleep -Milliseconds 3200
  $workers=0
  Check (!(Test-Listening $second) -and $workers -eq 0) 'An expired row ends listening at once, without another read'
  Set-Row $one 'codex' 120000
  Check (Test-Listening $second) 'Fresh row listens'
  $workers=0
  [IO.File]::SetLastWriteTimeUtc("$state\bridge.sqlite",[DateTime]::UtcNow.AddSeconds(-121))
  Check (!(Test-Listening $second) -and $workers -eq 0) 'A store without a refresh for two minutes is not listening and is not opened'
  Set-Row $one 'codex' 4000
  Check (Test-Listening $second) 'Listening before a failed read'
  $countingWorker=${function:Invoke-NodeWorker}
  function Invoke-NodeWorker { $script:workers++; @{ok=$false;message='fixture'} }
  $workers=0
  $bridgeSeen[(Get-FolderKey $one)].next=[DateTime]::MinValue
  Check ((Test-Listening $second) -and (Test-Listening $second) -and $workers -eq 1) 'A failed read keeps the last answer without retrying at once'
  Start-Sleep -Milliseconds 4100
  Check (!(Test-Listening $second) -and $workers -eq 1) 'A kept answer ends with its row, before the next try'
  $bridgeSeen[(Get-FolderKey $one)].next=[DateTime]::MinValue
  Check (!(Test-Listening $second) -and $workers -eq 2) 'A failed read is tried again when its time comes'
  $bridgeSeen.Clear()
  Check (!(Test-Listening $second)) 'A store that was never read is not listening'
  ${function:Invoke-NodeWorker}=$countingWorker
  $bridgeSeen.Clear()

  Write-Host '== Claude reasons'
  Clear-Sessions
  function Test-Reason($path,$kind,$reason,$label) {
    $card=Get-Card $path
    Check ($card.kind -eq $kind -and $card.reason -ceq $reason) "$label [$($card.kind)/$($card.reason)]"
  }
  $lead=New-ClaudePath
  Save-Rows $lead (New-Prompt),(New-Call 'Bash' 'r1') 10
  Test-Reason $lead 'run' '' 'Working has no reason'
  Set-Mark $lead 'wait' 'Bash'
  Test-Reason $lead 'wait' 'approval' 'Permission marker'
  Set-Mark $lead 'wait' 'ExitPlanMode'
  Test-Reason $lead 'wait' 'question' 'Permission marker for a plan'
  [IO.File]::Delete("$state\$([IO.Path]::GetFileNameWithoutExtension($lead)).wait")
  $request=[guid]::NewGuid().ToString('N')
  Set-Mark $lead "$request.ask" (ConvertTo-Json @{requestId=$request;tool='Bash';text='Bash: fixture'})
  Test-Reason $lead 'wait' 'approval' 'Pending request'
  Get-ChildItem $state -Filter '*.ask' | Remove-Item
  foreach ($tool in 'AskUserQuestion','ExitPlanMode') {
    Save-Rows $lead (New-Prompt),(New-Call $tool 'r2') 10
    Test-Reason $lead 'wait' 'question' $tool
  }
  $failures=1..3 | ForEach-Object { New-Call 'Bash' "e$_"; New-Result "e$_" 'fixture error' $true }
  Save-Rows $lead (@(New-Prompt)+$failures) 10
  Test-Reason $lead 'wait' 'stuck' 'Three failures'
  Save-Rows $lead (@(New-Prompt)+$failures+(New-Call 'AskUserQuestion' 'r3')) 10
  Test-Reason $lead 'wait' 'question' 'A question after three failures'
  Save-Rows $lead (@(New-Prompt)+$failures+(New-Call $wait 'r4')) 10
  Test-Reason $lead 'type' '' 'A bridge wait after three failures'
  Save-Rows $lead (@(New-Prompt)+(New-Call $wait 'r5')+(New-Result 'r5' $moved)+$failures) 10
  Test-Reason $lead 'wait' 'stuck' 'Three failures while a wait runs in the background'
  Save-Rows $lead (New-Prompt),(New-Reply 'Interrupted by nothing') 10
  Test-Reason $lead 'done' 'finished' 'Finished turn'
  Save-Rows $lead (New-Prompt),(New-Reply),(New-Prompt '[Request interrupted by user]') 10
  Test-Reason $lead 'done' 'stopped' 'Interrupted turn'
  Save-Rows $lead (New-Prompt),(New-Reply),(New-Prompt 'Next task') 10
  Test-Reason $lead 'think' '' 'A new prompt clears the reason'
  Set-Mark $lead 'hooked' '2.2'
  Set-Mark $lead 'event' 'Stop'
  Test-Reason $lead 'done' 'finished' 'Stop hook'
  Set-Mark $lead 'event' 'Interrupt'
  Test-Reason $lead 'done' 'stopped' 'Interrupt hook'
  Save-Rows $lead (New-Prompt),(New-Reply) 10
  Set-Mark $lead 'event' 'UserPromptSubmit'
  Test-Reason $lead 'think' '' 'Hook that resumes a finished turn'
  $broken=New-Reply 'API Error: fixture'
  $broken.isApiErrorMessage=$true
  Save-Rows $lead (New-Prompt),$broken 10
  Set-Mark $lead 'event' 'Stop'
  Test-Reason $lead 'done' 'failed' 'Stop hook after an API error'
  # Assumed row shape: isApiErrorMessage on an assistant text row, with a stop reason other than end_turn.
  Get-ChildItem $state -File | Where-Object { $_.Extension -in '.event','.hooked' } | Remove-Item
  $broken.message.stop_reason='stop_sequence'
  Save-Rows $lead (New-Prompt),$broken 10
  Test-Reason $lead 'done' 'failed' 'API error without a hook'
  Add-Rows $lead (New-Call 'Bash' 'r6')
  Test-Reason $lead 'run' '' 'Work after an API error'

  Write-Host '== Codex reasons'
  Clear-Sessions
  $lead=New-CodexPath
  Save-Rows $lead (New-CodexHead),(New-CodexCall 'q1' 'request_user_input') 10
  Test-Reason $lead 'wait' 'question' 'request_user_input'
  Save-Rows $lead (New-CodexHead),(New-CodexCall 'q2' 'shell') 10
  Set-Mark $lead 'wait' 'shell'
  Test-Reason $lead 'wait' 'approval' 'Permission marker'
  [IO.File]::Delete("$state\$([IO.Path]::GetFileNameWithoutExtension($lead)).wait")
  $failures=1..3 | ForEach-Object { New-CodexCall "e$_" 'shell'; New-CodexOutput "e$_" 'Process exited with exit code: 1' }
  Save-Rows $lead (@(New-CodexHead)+$failures) 10
  Test-Reason $lead 'wait' 'stuck' 'Three failures'
  Save-Rows $lead (New-CodexHead),(New-CodexRow @{type='task_complete'}) 10
  Test-Reason $lead 'done' 'finished' 'Finished turn'
  Save-Rows $lead (New-CodexHead),(New-CodexRow @{type='turn_aborted'}) 10
  Test-Reason $lead 'done' 'stopped' 'Aborted turn'
  Save-Rows $lead (New-CodexHead),(New-CodexCall 'q3' $wait) 10
  Set-Row $one 'codex' 120000
  $nextDesktopCheck=[DateTime]::UtcNow.AddMinutes(5)
  $live=@{status='completed';at=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();started=0}
  $desktopRows[[IO.Path]::GetFileName($lead)]=$live
  Test-Reason $lead 'done' 'finished' 'Desktop history: completed'
  $live.status='failed'
  Test-Reason $lead 'done' 'failed' 'Desktop history: failed'
  Check (!(Test-Listening $lead)) 'A failed desktop turn does not listen'
  $live.status='interrupted'
  Test-Reason $lead 'done' 'stopped' 'Desktop history: interrupted'
  Check (!(Test-Listening $lead)) 'An interrupted desktop turn does not listen'
  $live.status='inProgress'
  Test-Reason $lead 'think' '' 'Desktop history: in progress'
  Check (Test-Awaiting $lead) 'A desktop turn in progress awaits'
  $live.item='fileChange'
  Check (!(Test-Awaiting $lead)) 'An unfinished desktop edit is other work'
  $live.Remove('item')
  Set-Mark $lead 'hooked' '2.2'
  Set-Mark $lead 'event' 'Interrupt'
  [IO.File]::SetLastWriteTimeUtc("$state\$([IO.Path]::GetFileNameWithoutExtension($lead)).hooked",[DateTime]::UtcNow.AddSeconds(5))
  Test-Reason $lead 'done' 'stopped' 'Interrupt hook over desktop history'
  Write-Host '== How long a session stays'
  Clear-Sessions
  $done=New-ClaudePath; $codexDone=New-CodexPath; $quiet=New-ClaudePath; $asks=New-ClaudePath
  $helper=Join-Path $claude "projects\fixture\$([guid]::NewGuid())\subagents\agent-a1b2c3d4e5f60718.jsonl"
  foreach ($age in 1200,7200,15000) {
    Save-Rows $done (New-Prompt),(New-Reply) $age
    Save-Rows $codexDone (New-CodexHead),(New-CodexRow @{type='task_complete'}) $age
    Save-Rows $quiet (New-Prompt),(New-Call 'Bash' 'k1') $age
    Save-Rows $asks (New-Prompt),(New-Call 'AskUserQuestion' 'k2') $age
    Save-Rows $helper (New-Prompt),(New-Reply) $age
    $here=@(Get-Agents | ForEach-Object { $_.id })
    $want=if ($age -eq 1200) { $done,$codexDone,$quiet,$asks,$helper } elseif ($age -eq 7200) { $done,$codexDone,$asks } else { @() }
    Check (!(Compare-Object @($want) $here)) "After $($age/60) minutes: $(@($want).Count) of 5 sessions"
  }
  Clear-Sessions
  $many=foreach ($n in 1..12) { $path=New-ClaudePath; Save-Rows $path (New-Prompt),(New-Reply) (3600+$n*60); $path }
  Check (!(Compare-Object $many[0..7] @(Get-Agents | ForEach-Object { $_.id }))) 'Only the eight latest finished sessions stay'
  $null=Act @{action='dismiss';id=$many[0]}
  Check (@(Get-Agents | ForEach-Object { $_.id }) -notcontains $many[0]) 'A finished session can be dismissed'

  Write-Host '== Edits from earlier turns'
  Clear-Sessions
  $lead=New-ClaudePath
  function New-Edit($file,$id,$ago=0) { New-Row 'assistant' @{role='assistant';stop_reason='tool_use';content=@(@{type='tool_use';id=$id;name='Edit';input=@{file_path=(Join-Path $cwd $file)}})} $ago }
  Save-Rows $lead (New-Prompt),(New-Edit 'old.js' 'd0' 4000),(New-Edit 'a.js' 'd1' 600),(New-Edit 'b.js' 'd2' 500)
  $card=Get-Card $lead
  Check ($card.edits.Count -eq 3 -and !$card.earlierEdits.Count -and !$card.ContainsKey('editTimes')) 'Edits of this turn are current'
  Add-Rows $lead (New-Prompt 'Next task'),(New-Edit 'b.js' 'd3')
  $card=Get-Card $lead
  Check ("$($card.edits | Split-Path -Leaf)" -eq 'b.js' -and "$($card.earlierEdits | Split-Path -Leaf)" -eq 'a.js') 'A new prompt keeps the edits of the last hour apart from its own'
  Add-Rows $lead (New-Prompt ('x'*300000))
  Check ("$(@((Get-Card $lead).earlierEdits | Split-Path -Leaf | Sort-Object))" -eq 'a.js b.js') 'Edits that scrolled out of the tail are kept'

  Write-Host '== Listening in the background'
  Clear-Sessions
  $lead=New-ClaudePath
  $file="$state\$([IO.Path]::GetFileNameWithoutExtension($lead)).standby"
  function Set-Standby($more=@{},$age=0) { [IO.File]::WriteAllText($file,(ConvertTo-Json (@{role='claude'}+$more) -Compress)); [IO.File]::SetLastWriteTimeUtc($file,[DateTime]::UtcNow.AddSeconds(-$age)) }
  Save-Rows $lead (New-Prompt),(New-Reply) 10
  Set-Standby
  $card=Get-Card $lead
  Check ($card.listening -and $card.background -and $card.hooked -and !$card.awaiting -and $card.kind -eq 'done' -and $card.reason -eq 'finished') 'A finished session that can be woken stays finished'
  Set-Standby @{open=$true}
  Check ((Test-Awaiting $lead) -and (Get-Card $lead).now -eq 'Waiting for the other agent') 'It waits while shared work is with the other agent'
  Set-Standby @{busy=$true}
  Check (!(Get-Card $lead).listening -and !(Get-Card $lead).background) 'A woken session no longer listens'
  Set-Standby @{} 80
  Check (!(Get-Card $lead).listening) 'A file nobody refreshes is not a listener'
  [IO.File]::WriteAllText($file,'{broken')
  Check (!(Get-Card $lead).listening) 'A damaged file is ignored'
  Save-Rows $lead (New-Prompt),(New-Reply) 18000
  Set-Standby
  Check (!(Get-Card $lead)) 'An idle session still leaves the floor'
  Set-Standby @{open=$true}
  Check (Test-Awaiting $lead) 'A session that waits for shared work stays on the floor'
  Save-Rows $lead (New-Prompt),(New-Call 'Bash' 's1')
  Check (!(Get-Card $lead).background) 'A working session is not in the background'
  Save-Rows $lead (New-Prompt),(New-Reply) 10
  Set-Standby
  $null=Get-Agents
  $reply=Act @{action='msg';id=$lead;text='Hello'}
  Check ($reply -match 'wakes this agent now') 'A message to it says what happens'
  Check ((Act @{action='resume';id=$lead;text='Hello'}) -match 'still open') 'An open session is not started a second time'
  [IO.File]::Delete($file)
  Write-Host "Passed $passed listening and reason checks with synthetic sessions."
} finally {
  foreach ($name in $savedEnv.Keys) { [Environment]::SetEnvironmentVariable($name,$savedEnv[$name]) }
  if ((Split-Path $box -Leaf) -match '^CrewfloorStatus-[a-f0-9]{32}$' -and (Test-Path -LiteralPath $box) -and (Resolve-Path -LiteralPath $box).Path -eq $box) {
    Remove-Item -LiteralPath $box -Recurse -Force -ErrorAction Continue # Never hides why the suite stopped.
  }
}
