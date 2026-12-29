# Windows PowerShell 5.1. Synthetic Claude Code sessions, hooks and approvals in a disposable profile.
# Row and payload field names follow Claude Code 2.1.358 transcripts and the public hook reference.
# Every value is invented. No provider starts, and nothing here proves that a model read a message.
# Exits 1 while any check fails. A failure is a reproducer, so do not relax the check to pass.
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$box=Join-Path ([IO.Path]::GetTempPath()) "CrewfloorInterop-$([guid]::NewGuid().ToString('N'))"
$plain=New-Object Text.UTF8Encoding($false)
$failures=New-Object Collections.Generic.List[string]
$pendingChecks=New-Object Collections.Generic.List[string]
$started=New-Object Collections.Generic.List[object]
$savedEnv=@{}
foreach ($name in 'CLAUDE_CONFIG_DIR','CODEX_HOME','USERPROFILE','APPDATA','LOCALAPPDATA','Path') { $savedEnv[$name]=[Environment]::GetEnvironmentVariable($name) }

function Test-Case($ok,$label,$detail='') {
  if ($ok) { Write-Host "PASS $label"; return }
  $failures.Add($label)
  Write-Host "FAIL $label$(if ($detail) { " [$detail]" })"
}
function Require($ok,$why) { if (!$ok) { throw "Fixture setup: $why" } }

# --- Transcript builders ---
function New-Row($type,$cwd,$message,$extra=@{}) {
  $row=@{type=$type;cwd=$cwd;version='2.1.358';gitBranch='fixture';isSidechain=$false;userType='external'
    uuid=[guid]::NewGuid().ToString();timestamp=[DateTime]::UtcNow.ToString('o')}
  if ($message) { $row.message=$message }
  foreach ($key in $extra.Keys) { $row[$key]=$extra[$key] }
  return $row
}
function New-Prompt($cwd,$text,$extra=@{}) { New-Row 'user' $cwd @{role='user';content=$text} $extra }
function New-ToolCall($cwd,$tool,$in,$usage,$extra=@{}) {
  New-Row 'assistant' $cwd @{role='assistant';model='claude-fixture';stop_reason='tool_use';usage=$usage
    content=@(@{type='tool_use';id="toolu_$([guid]::NewGuid().ToString('N'))";name=$tool;input=$in})} $extra
}
function New-ToolResult($cwd,$content,$failed=$false,$extra=@{}) {
  New-Row 'user' $cwd @{role='user';content=@(@{type='tool_result';tool_use_id='toolu_fixture';is_error=$failed;content=$content})} $extra
}
function New-Reply($cwd,$text,$usage,$extra=@{}) {
  New-Row 'assistant' $cwd @{role='assistant';model='claude-fixture';stop_reason='end_turn';usage=$usage
    content=@(@{type='text';text=$text})} $extra
}
function New-Usage($in,$read,$write,$out) {
  @{input_tokens=$in;cache_read_input_tokens=$read;cache_creation_input_tokens=$write;output_tokens=$out}
}
# Backdate by default so the next hook is newer than the transcript, as with a real tool call.
function Write-Session($path,$rows,$ageSeconds=10) {
  $null=[IO.Directory]::CreateDirectory((Split-Path $path))
  $lines=foreach ($row in $rows) { ConvertTo-Json $row -Depth 10 -Compress }
  [IO.File]::WriteAllText($path,(($lines -join "`n")+"`n"),$plain)
  [IO.File]::SetLastWriteTimeUtc($path,[DateTime]::UtcNow.AddSeconds(-$ageSeconds))
}
function New-LeadPath($slug) { Join-Path $claude "projects\$slug\$([guid]::NewGuid()).jsonl" }
function Get-Card($path) { Get-Agents | Where-Object { $_.id -eq $path } }

# --- Hook helpers ---
function New-Payload($event,$path,$cwd,$more=@{}) {
  $payload=@{hook_event_name=$event;transcript_path=$path;cwd=$cwd
    session_id=[IO.Path]::GetFileNameWithoutExtension($path);permission_mode='default'}
  foreach ($key in $more.Keys) { $payload[$key]=$more[$key] }
  return $payload
}
function Start-Hook($payload) {
  $info=New-Object Diagnostics.ProcessStartInfo
  $info.FileName='powershell.exe'
  $info.Arguments='-NoProfile -ExecutionPolicy Bypass -File "'+$hook+'"'
  $info.UseShellExecute=$false
  $info.CreateNoWindow=$true
  $info.RedirectStandardInput=$info.RedirectStandardOutput=$true
  $proc=[Diagnostics.Process]::Start($info)
  $started.Add($proc)
  $bytes=$plain.GetBytes((ConvertTo-Json $payload -Depth 8 -Compress))
  $proc.StandardInput.BaseStream.Write($bytes,0,$bytes.Length)
  $proc.StandardInput.Close()
  return $proc
}
function Read-Hook($proc) {
  if (!$proc.WaitForExit(20000)) { throw 'Hook did not finish' }
  $text=$proc.StandardOutput.ReadToEnd()
  if ($proc.ExitCode) { throw "Hook exit $($proc.ExitCode)" }
  if ($text) { return ($text | ConvertFrom-Json) }
}
function Send-Hook($event,$path,$cwd,$more=@{}) { Read-Hook (Start-Hook (New-Payload $event $path $cwd $more)) }
function Get-Mark($path,$suffix) { Join-Path $state "$([IO.Path]::GetFileNameWithoutExtension($path)).$suffix" }
function Test-Mark($path,$suffix) { [IO.File]::Exists((Get-Mark $path $suffix)) }
# Wait for the hooks to publish their requests while keeping the page heartbeat fresh.
function Wait-Requests($path,$count) {
  for ($i=0;$i -lt 100;$i++) {
    [IO.File]::WriteAllText("$state\office-open",'')
    $list=@((Get-Card $path).requests | Where-Object { $_ })
    if ($list.Count -ge $count) { return $list }
    Start-Sleep -Milliseconds 100
  }
  throw "Expected $count pending requests, found $($list.Count)"
}

try {
  $null=New-Item $box -ItemType Directory
  $env:CLAUDE_CONFIG_DIR=Join-Path $box 'claude'
  $env:CODEX_HOME=Join-Path $box 'codex'
  $code=[IO.File]::ReadAllText("$root\office.ps1")
  $code=$code.Substring(0,$code.IndexOf('$listener = New-Object'))
  $code=$code.Replace('Join-Path $HOME ','Join-Path $box ').Replace('Join-Path $PSScriptRoot ','Join-Path $root ')
  . ([scriptblock]::Create($code))
  $ErrorActionPreference='Stop'
  Require ($state -eq "$box\.agent-office" -and $claude -eq "$box\claude" -and $codex -eq "$box\codex") 'profile is not isolated'
  $hook=Join-Path $box 'hook.ps1'
  $hookCode=[IO.File]::ReadAllText("$root\hook.ps1").Replace('Join-Path $HOME ','Join-Path $PSScriptRoot ')
  Require (!$hookCode.Contains('$HOME')) 'hook still points at the real profile'
  [IO.File]::WriteAllText($hook,$hookCode)

  # Two real folders share a basename.
  $one=Join-Path $box 'one\client'
  $two=Join-Path $box 'two\client'
  $null=New-Item $one,$two -ItemType Directory
  $lead=New-LeadPath 'one-client'
  $leadId=[IO.Path]::GetFileNameWithoutExtension($lead)
  $child=Join-Path (Split-Path $lead) "$leadId\subagents\agent-a1b2c3d4e5f60718.jsonl"
  $second=New-LeadPath 'two-client'
  $side=@{isSidechain=$true;agentId='a1b2c3d4e5f60718'}

  Write-Host '== Identity and folders'
  $leadRows=@(
    @{type='agent-name';agentName='Harbor';sessionId=$leadId}
    (New-Prompt $one 'Lead fixture task')
    (New-ToolCall $one 'Bash' @{command='old step'} (New-Usage 1 2 3 4))
    (New-ToolResult $one 'ok')
    (New-ToolCall $one 'Bash' @{command='lead step'} (New-Usage 10 2000 300 40))
  )
  Write-Session $lead $leadRows
  Write-Session $child @(
    (New-Prompt $one 'Child fixture task' $side)
    (New-ToolCall $one 'Read' @{file_path="$one\child.txt"} (New-Usage 7 70 700 7) ($side+@{agentName='Birch'}))
  )
  Write-Session $second @(
    (New-Prompt $two 'Second project task')
    (New-ToolCall $two 'Edit' @{file_path="$two\app.js"} (New-Usage 5 6 7 8))
  )
  $cards=@(Get-Agents)
  $l=$cards | Where-Object id -eq $lead
  $c=$cards | Where-Object id -eq $child
  $s=$cards | Where-Object id -eq $second
  Test-Case ($cards.Count -eq 3 -and @($cards | Where-Object source -ne 'claude').Count -eq 0) 'Three Claude sessions discovered'
  Test-Case ($l.title -eq 'Harbor' -and !$l.sub -and $crewNames -contains $l.customName) 'A lead gets a crew name, with the chat title under it' $l.customName
  Test-Case ($crewNames -contains $s.customName -and !$s.title -and $s.customName -ne $l.customName) 'An unnamed chat gets its own crew name' $s.customName
  $names="$($l.customName) $($s.customName)"; $meta=Load-Meta
  Test-Case ("$((Get-Card $lead).customName) $((Get-Card $second).customName)" -eq $names) 'Crew names survive a restart' $names
  Test-Case ($c.sub -and $c.parentId -eq $leadId -and $c.sessionKey -ne $l.sessionKey -and $c.customName -eq 'Birch') 'Child has its own identity and parent' $c.customName
  Test-Case ($l.project -eq $s.project -and $l.cwd -eq $one -and $s.cwd -eq $two) 'Same basename stays two folders'
  # Helpers of one lead must be told apart by their job, not by an ID.
  $titled=Join-Path (Split-Path $child) 'agent-b1b2c3d4e5f60718.jsonl'
  $titleFile=$titled -replace '\.jsonl$','.meta.json'
  Write-Session $titled @((New-Prompt $one 'Titled child' @{isSidechain=$true;agentId='b1b2c3d4e5f60718'}))
  $helperName=(Get-Card $titled).customName
  Test-Case ($crewNames -contains $helperName -and !(Get-Card $titled).title) 'A helper without a title still has a crew name' $helperName
  [IO.File]::WriteAllText($titleFile,'',$plain)
  $null=Get-Card $titled
  [IO.File]::WriteAllText($titleFile,'{broken',$plain)
  Test-Case (!(Get-Card $titled).title) 'An unreadable title file is ignored'
  [IO.File]::WriteAllText($titleFile,'{"agentType":"general-purpose","description":"Check  the login\nflow"}',$plain)
  Test-Case ((Get-Card $titled).title -eq 'Check the login flow' -and (Get-Card $titled).customName -eq $helperName -and (Get-Card $titled).parentId -eq $leadId) 'The job of a helper appears under its unchanged name' (Get-Card $titled).title
  [IO.File]::Delete($titled); [IO.File]::Delete($titleFile)

  $shared=New-LeadPath 'one-client'
  Write-Session $shared @(
    @{type='agent-name';agentName='Quarry'}
    (New-Prompt $one 'Shared lead task')
    (New-ToolCall $one 'Bash' @{command='shared lead step'} (New-Usage 11 12 13 14))
    (New-Prompt $one 'Sidechain task' $side)
    (New-ToolCall $one 'Read' @{file_path='x'} (New-Usage 900 900 900 900) $side)
  )
  $a=Get-Card $shared
  Test-Case ($a.task -eq 'Shared lead task' -and $a.tokens -eq 50 -and $a.toolCount -eq 1 -and $a.kind -eq 'run') 'Sidechain rows leave lead task, usage and activity alone'
  $sharedNamed=New-LeadPath 'one-client'
  Write-Session $sharedNamed @(
    @{type='agent-name';agentName='Quarry'}
    (New-Prompt $one 'Shared lead task')
    (New-Prompt $one 'Sidechain task' ($side+@{agentName='Intruder'}))
  )
  $a=Get-Card $sharedNamed
  Test-Case ($a.title -eq 'Quarry') 'G1 Sidechain row cannot rename the lead' "titled $($a.title)"

  $odd=Join-Path $box 'subagents'
  $null=New-Item $odd -ItemType Directory
  $oddLead=New-LeadPath 'work-subagents'
  Write-Session $oddLead @((New-Prompt $odd 'Lead in an oddly named folder'))
  Test-Case (!(Get-Card $oddLead).sub) 'G2 Lead in a project folder named subagents stays a lead'

  # The client repeats name rows, but observed gaps can exceed the 256 KiB tail.
  $long=New-LeadPath 'one-client'
  $rows=@(@{type='agent-name';agentName='Longview'}; (New-Prompt $one 'Long task'))
  Write-Session $long $rows
  Require ((Get-Card $long).title -eq 'Longview') 'long session was not titled'
  $pad='x'*4000
  Write-Session $long ($rows+@(1..75 | ForEach-Object { New-ToolResult $one $pad })) 5
  Require ((Get-Item $long).Length -gt 262144) 'long session is too short'
  $a=Get-Card $long
  Test-Case ($a.task -eq 'Long task') 'Task survives after it leaves the transcript tail'
  Test-Case ($a.title -eq 'Longview') 'G3 Lead title survives after it leaves the transcript tail' "titled $($a.title)"
  # Large bookkeeping rows can fill the tail and push out every conversation row.
  $rows=@((New-Prompt $one 'Quiet ending'); (New-Reply $one 'All finished' (New-Usage 1 1 1 1)))
  $buried=New-LeadPath 'one-client'
  Write-Session $buried $rows
  Require ((Get-Card $buried).kind -eq 'done') 'finished session was not done'
  Write-Session $buried ($rows+@(1..75 | ForEach-Object { @{type='api-request-blob';message=$pad} })) 5
  Test-Case ((Get-Card $buried).kind -eq 'done') 'G4 Finished turn stays finished when bookkeeping rows fill the tail' (Get-Card $buried).kind
  foreach ($path in $shared,$sharedNamed,$oddLead,$long,$buried) { [IO.File]::Delete($path) }

  Write-Host '== Usage'
  Test-Case ($l.inTok -eq 10 -and $l.cacheTok -eq 2000 -and $l.writeTok -eq 300 -and $l.outTok -eq 40 -and $l.tokens -eq 2350 -and $l.usageScope -eq 'latest') 'Latest lead usage includes cache reads and creation' "$($l.tokens)"
  Test-Case ($c.tokens -eq 784) 'Child usage stays on the child' "$($c.tokens)"
  $quota=New-LeadPath 'one-client'
  Write-Session $quota @(
    (New-Prompt $one 'Usage fixture')
    (New-Reply $one 'Partial' (New-Usage 10 20 30 40))
    (New-Row 'assistant' $one @{role='assistant';model='<synthetic>';stop_reason='stop_sequence';usage=(New-Usage 0 0 0 0);content=@(@{type='text';text='API Error fixture'})})
  )
  $a=Get-Card $quota
  Test-Case ($a.tokens -eq 100 -and $a.model -eq 'claude-fixture') 'G5 Synthetic error row keeps the last real usage and model (assumed shape)' "tokens $($a.tokens), model $($a.model)"
  [IO.File]::Delete($quota)

  Write-Host '== Activity'
  Test-Case ($l.kind -eq 'run' -and $l.pending) 'Tool call shows as working'
  $tool=New-LeadPath 'one-client'
  $call=New-ToolCall $one 'Bash' @{command='npm test'} (New-Usage 1 1 1 1)
  Write-Session $tool @((New-Prompt $one 'Tool task'); $call; (New-ToolResult $one 'Exit code 1 fixture' $true))
  $a=Get-Card $tool
  Test-Case ($a.errors -eq 1 -and $a.lastError -eq 'Exit code 1 fixture' -and $a.kind -eq 'think') 'Failed tool is counted and work continues'
  Write-Session $tool @((New-Prompt $one 'Tool task'); $call; (New-ToolResult $one @(@{type='text';text='Block error fixture'}) $true)) 9
  $a=Get-Card $tool
  Test-Case ($a.errors -eq 1 -and $a.lastError -eq 'Block error fixture') 'G6 Failed tool with block content keeps its error text' "errors $($a.errors), text '$($a.lastError)'"
  Write-Session $tool (@((New-Prompt $one 'Tool task'))+@(1..3 | ForEach-Object { $call; New-ToolResult $one 'failed' $true })) 8
  Test-Case ((Get-Card $tool).kind -eq 'wait') 'Three failures in a row ask for attention'
  Write-Session $tool @((New-Prompt $one 'Tool task'); $call; (New-ToolResult $one 'failed' $true); $call; (New-ToolResult $one 'ok'); (New-Reply $one 'All finished' (New-Usage 1 1 1 1))) 7
  $a=Get-Card $tool
  Test-Case ($a.kind -eq 'done' -and !$a.errors -and !$a.pending) 'Completed turn shows as done'
  $null=Send-Hook 'UserPromptSubmit' $tool $one
  Test-Case ((Get-Card $tool).kind -eq 'think') 'New prompt moves done to working'
  $bash=@{tool_name='Bash';tool_input=@{command='npm test'}}
  Require (!(Test-Path "$state\office-open")) 'page heartbeat should be absent'
  Test-Case (!(Send-Hook 'PermissionRequest' $tool $one $bash)) 'Closed page leaves the decision to the terminal'
  Test-Case ((Get-Card $tool).kind -eq 'wait') 'Permission request moves working to waiting'
  $null=Send-Hook 'PostToolUse' $tool $one ($bash+@{agent_id='child-1';agent_type='Explore'})
  Test-Case ((Get-Card $tool).kind -eq 'wait') 'Child tool result does not end the lead wait'
  $null=Send-Hook 'PostToolUse' $tool $one $bash
  Test-Case ((Get-Card $tool).kind -eq 'think') 'Lead tool result moves waiting to working'
  $null=Send-Hook 'PermissionRequest' $tool $one @{tool_name='Bash';tool_input=@{command='needs approval'}}
  $null=Send-Hook 'PostToolUse' $tool $one @{tool_name='Read';tool_input=@{file_path='other.txt'};tool_use_id='toolu_parallel'}
  Test-Case ((Get-Card $tool).kind -eq 'wait') 'G7 Parallel tool result does not hide an unanswered request' (Get-Card $tool).kind
  # The hook reference gives PostToolUse a tool_use_id but PermissionRequest none. Two Bash calls differ only by input.
  $null=Send-Hook 'PermissionRequest' $tool $one @{tool_name='Bash';tool_input=@{command='needs approval'}}
  $null=Send-Hook 'PostToolUse' $tool $one @{tool_name='Bash';tool_input=@{command='already allowed'};tool_use_id='toolu_parallel'}
  Test-Case ((Get-Card $tool).kind -eq 'wait') 'G10 Parallel call to the same tool does not hide an unanswered request' (Get-Card $tool).kind
  $null=Send-Hook 'PostToolUse' $tool $one @{tool_name='Bash';tool_input=@{command='needs approval'};tool_use_id='toolu_approved'}
  Test-Case ((Get-Card $tool).kind -eq 'think') 'Result of the approved call ends the wait'
  $null=Send-Hook 'Stop' $tool $one
  Test-Case ((Get-Card $tool).kind -eq 'done') 'Stop hook moves working to done'
  Write-Session $tool @((New-Prompt $one 'Tool task'); $call) 10
  $null=Send-Hook 'PreToolUse' $tool $one $bash
  Require ((Get-Card $tool).kind -eq 'run') 'interrupt fixture is not working'
  $null=Send-Hook 'Interrupt' $tool $one
  Test-Case ((Get-Card $tool).kind -notin 'run','think') 'G8 Interrupt hook ends the working state' (Get-Card $tool).kind
  Write-Session $tool @((New-Prompt $one 'Tool task'); $call; (New-Prompt $one '[Request interrupted by user]')) 0
  Test-Case ((Get-Card $tool).kind -eq 'done') 'Interrupted transcript row shows as done'

  Write-Host '== Message delivery'
  # Pickup means a hook process returned the text. It is not a model acknowledgement.
  foreach ($path in $lead,$second) { $null=Send-Hook 'PreToolUse' $path $(if ($path -eq $lead) { $one } else { $two }) $bash }
  Require ((Get-Card $lead).kind -eq 'run') 'lead is not active'
  $null=Act @{action='broadcast';text='for folder one';cwd=$one}
  Test-Case ((Test-Mark $lead 'msg') -and !(Test-Mark $second 'msg') -and !(Test-Mark $child 'msg')) 'Broadcast stays with leads in the exact folder'
  $before=[IO.File]::GetLastWriteTimeUtc((Get-Mark $lead 'hooked'))
  foreach ($event in 'PostToolUse','PostToolUseFailure','UserPromptSubmit','Stop','Interrupt') {
    $reply=Send-Hook $event $lead $one ($bash+@{agent_id='child-1';agent_type='Explore'})
    Test-Case (!$reply -and (Test-Mark $lead 'msg') -and !(Test-Mark $lead 'receipt')) "Child $event cannot take the lead message"
  }
  Test-Case ([IO.File]::ReadAllText((Get-Mark $lead 'event')) -eq 'PreToolUse' -and [IO.File]::GetLastWriteTimeUtc((Get-Mark $lead 'hooked')) -eq $before) 'Child events leave the lead signal alone'
  Test-Case (!(Send-Hook 'PostToolUse' $second $two $bash) -and (Test-Mark $lead 'msg')) 'Other project cannot take the lead message'
  # A main session started with --agent has agent_type but no agent_id.
  $reply=Send-Hook 'PostToolUse' $lead $one ($bash+@{agent_type='reviewer'})
  Test-Case ($reply.hookSpecificOutput.hookEventName -eq 'PostToolUse' -and $reply.hookSpecificOutput.additionalContext -like '*for folder one') 'Lead with only agent_type receives its message'
  Test-Case (!(Test-Mark $lead 'msg') -and !(Send-Hook 'PostToolUse' $lead $one $bash)) 'Message is handed over once'
  $receipt=[IO.File]::ReadAllText((Get-Mark $lead 'receipt')) | ConvertFrom-Json
  $a=Get-Card $lead
  Test-Case ($receipt.event -eq 'PostToolUse' -and $a.delivery -ceq 'Picked up' -and "$($receipt | ConvertTo-Json)" -notmatch 'acknowledg|read by') 'Receipt claims hook pickup only'
  $null=Act @{action='msg';id=$lead;text='after a failure'}
  $reply=Send-Hook 'PostToolUseFailure' $lead $one ($bash+@{error='Exit code 1 fixture'})
  Test-Case ($reply.hookSpecificOutput.hookEventName -eq 'PostToolUseFailure' -and $reply.hookSpecificOutput.additionalContext -like '*after a failure') 'Failed tool delivers with the matching event name'
  $null=Act @{action='msg';id=$lead;text='before stopping'}
  $reply=Send-Hook 'Stop' $lead $one @{stop_hook_active=$false}
  Test-Case ($reply.decision -eq 'block' -and $reply.reason -eq 'before stopping') 'Stop hands over the message and asks Claude to continue'
  Test-Case ((Get-Card $lead).kind -ne 'done') 'G9 Lead told to continue is not shown as finished' (Get-Card $lead).kind

  Write-Host '== Session pass'
  Write-Session $lead $leadRows
  $null=Send-Hook 'PreToolUse' $lead $one $bash
  $status=@{tool_name='Bash';tool_input=@{command='git status'}}
  # The server decides from its latest poll.
  Require ((Get-Card $lead).kind -eq 'run') 'lead is not active for the pass'
  $grant=Act @{action='sessionPass';id=$lead;commands=@('git status');minutes=15}
  Require $grant.ok $grant.message
  Test-Case ((Send-Hook 'PermissionRequest' $lead $one $status).hookSpecificOutput.decision.behavior -eq 'allow') 'Pass applies to its lead'
  Test-Case (!(Send-Hook 'PermissionRequest' $lead $one ($status+@{agent_id='child-1';agent_type='Explore'}))) 'Child sharing the transcript cannot use the pass'
  Test-Case (!(Send-Hook 'PermissionRequest' $second $two $status)) 'Pass does not reach the same basename elsewhere'
  Test-Case (!(Send-Hook 'PermissionRequest' $lead $two $status)) 'Pass does not follow the session to another folder'
  Test-Case (!(Act @{action='sessionPass';id=$child;commands=@('git status');minutes=15}).ok) 'Child card cannot be given a pass'
  $null=Send-Hook 'Stop' $lead $one @{agent_id='child-1';agent_type='Explore'}
  Test-Case (Test-Mark $lead 'pass') 'Child stop leaves the pass'
  $null=Send-Hook 'Interrupt' $lead $one
  Test-Case (!(Test-Mark $lead 'pass')) 'Lead interrupt removes the pass'

  Write-Host '== Concurrent approvals'
  foreach ($path in $lead,$second) { [IO.File]::Delete((Get-Mark $path 'wait')) }
  [IO.File]::WriteAllText("$state\office-open",'')
  $leadHook=Start-Hook (New-Payload 'PermissionRequest' $lead $one @{tool_name='Bash';tool_input=@{command='lead request'}})
  $childHook=Start-Hook (New-Payload 'PermissionRequest' $lead $one @{tool_name='Bash';tool_input=@{command='child request'};agent_id='child-1';agent_type='Explore'})
  $otherHook=Start-Hook (New-Payload 'PermissionRequest' $second $two @{tool_name='Bash';tool_input=@{command='other request'}})
  $asks=@(Wait-Requests $lead 2)
  $otherAsk=@(Wait-Requests $second 1)
  $leadAsk=$asks | Where-Object { $_.text -eq 'Bash: lead request' }
  $childAsk=$asks | Where-Object { $_.text -eq 'Bash: child request' }
  Test-Case ($asks.Count -eq 2 -and $otherAsk.Count -eq 1 -and @(@($asks)+$otherAsk | ForEach-Object requestId | Select-Object -Unique).Count -eq 3) 'Three requests keep separate IDs'
  Test-Case ($childAsk.child -eq $true -and $leadAsk.child -eq $false) 'Child request is labeled'
  Test-Case ((Act @{action='allow';id=$second;requestId=$leadAsk.requestId}) -like '*expired*') 'Another session cannot answer the lead request'
  $null=Act @{action='deny';id=$lead;requestId=$childAsk.requestId;reason='Child fixture denied'}
  $d=(Read-Hook $childHook).hookSpecificOutput.decision
  Test-Case ($d.behavior -eq 'deny' -and $d.message -eq 'Child fixture denied') 'Child receives its own denial'
  Test-Case (!$leadHook.HasExited -and !$otherHook.HasExited -and (Test-Mark $lead 'wait')) 'Other requests keep waiting'
  $null=Act @{action='deny';id=$second;requestId=$otherAsk[0].requestId;reason='Other fixture denied'}
  $null=Act @{action='allow';id=$lead;requestId=$leadAsk.requestId}
  Test-Case ((Read-Hook $leadHook).hookSpecificOutput.decision.behavior -eq 'allow') 'Lead receives its own approval'
  Test-Case ((Read-Hook $otherHook).hookSpecificOutput.decision.message -eq 'Other fixture denied') 'Other project receives its own denial'
  # The same command twice can only be told apart by request ID.
  $twins=foreach ($n in 1,2) { Start-Hook (New-Payload 'PermissionRequest' $lead $one $bash) }
  $asks=@(Wait-Requests $lead 2)
  $null=Act @{action='allow';id=$lead;requestId=$asks[0].requestId}
  $null=Act @{action='deny';id=$lead;requestId=$asks[1].requestId}
  $answers=@($twins | ForEach-Object { (Read-Hook $_).hookSpecificOutput.decision.behavior } | Sort-Object)
  Test-Case (($answers -join ',') -eq 'allow,deny') 'Identical commands receive one decision each' ($answers -join ',')
  Test-Case (!(Get-ChildItem $state | Where-Object Name -match '\.(ask|answer|tmp)$')) 'Answered requests leave no files'
  [IO.File]::Delete("$state\office-open")

  Write-Host '== Hook configuration'
  $checkout=Join-Path $box 'crewfloor-main'
  $null=New-Item $checkout,$codex -ItemType Directory -Force
  foreach ($name in 'install-hooks.ps1','hook.ps1','hook-config.ps1') { Copy-Item "$root\$name" $checkout }
  & "$checkout\install-hooks.ps1" | Out-Null
  $claudeHooks=([IO.File]::ReadAllText("$claude\settings.json") | ConvertFrom-Json).hooks
  $codexHooks=([IO.File]::ReadAllText("$codex\hooks.json") | ConvertFrom-Json).hooks
  $core='PermissionRequest,PostToolUse,PreToolUse,Stop,UserPromptSubmit'
  Test-Case ((($codexHooks.PSObject.Properties.Name | Sort-Object) -join ',') -eq $core) 'Codex gets the five core events'
  Test-Case ((($claudeHooks.PSObject.Properties.Name | Sort-Object) -join ',') -eq 'Interrupt,PermissionRequest,PostToolUse,PostToolUseFailure,PreToolUse,Stop,UserPromptSubmit') 'Claude also gets failure and interrupt events'
  $own=$claudeHooks.PermissionRequest[0].hooks[0]
  Test-Case ($own.timeout -gt 90 -and (Test-OfficeHook $own $checkout)) 'Approval timeout outlasts the 90 second hold'
  Test-Case (!(Test-OfficeHook ([pscustomobject]@{type='command';command='echo crewfloor-main/hook.ps1'}) $checkout)) 'Command that mentions Crewfloor is not claimed'

  Write-Host '== CLI discovery'
  # Hooks live in settings that the desktop app shares, so they run without a standalone CLI.
  $env:APPDATA=Join-Path $box 'roaming'
  $env:LOCALAPPDATA=Join-Path $box 'local'
  $env:Path=Join-Path $env:SystemRoot 'System32'
  function Add-Exe($path) { $null=[IO.Directory]::CreateDirectory((Split-Path $path)); [IO.File]::WriteAllText($path,'') }
  # Keep the saved PATH of the PC running the tests out of the results.
  $savedDirs=@()
  function Get-SavedPath { $savedDirs }
  $script:nextCheck=[DateTime]::MinValue
  $desktopCopy="$env:LOCALAPPDATA\Claude-Data\claude_fixture\claude-code\2.1.358\0123456789ab\claude.exe"
  Add-Exe $desktopCopy
  Test-Case ((Get-OfficeIntegration).claude -match '5/5' -and !(Find-Cli 'claude')) 'Desktop app alone gives working hooks and no launchable CLI'
  Test-Case ((Get-CliStatus 'claude') -eq 'desktop' -and (Get-CliStatus 'codex') -eq 'missing') 'Desktop-only Claude is reported separately from a missing CLI'
  $reply=Act @{action='hire';source='claude';cwd=$one;text='fixture';worktree=$true}
  Test-Case ($reply -like 'Claude Desktop detected*' -and !(Get-ChildItem (Split-Path $one) | Where-Object Name -like 'client-*')) 'Missing CLI stops a hire before creating a worktree'
  Test-Case ((Run 'claude' $one '' 'fixture') -eq $desktopOnly) 'Normal hire explains the same desktop-only state'
  $privateDir=Split-Path $desktopCopy
  $env:Path+=";$privateDir"
  Test-Case (!(Find-Cli 'claude')) 'Ignores the private desktop executable even on process PATH'
  $env:Path=Join-Path $env:SystemRoot 'System32'
  $savedDirs=@('relative',$privateDir,"$box\empty")
  $null=[IO.Directory]::CreateDirectory("$box\empty\claude.exe")
  Test-Case (!(Find-Cli 'claude')) 'Skips private desktop copies and directories named claude.exe on saved PATH'
  $savedDirs+='"'+$box+'\later install"'
  Add-Exe "$box\later install\claude.exe"
  Test-Case ((Find-Cli 'claude') -eq "$box\later install\claude.exe" -and (Get-CliStatus 'claude') -eq 'found') 'Finds an install added to the saved PATH after startup' (Find-Cli 'claude')
  # Lowest priority first, so each install has to win over the ones already present.
  foreach ($path in "$box\.local\bin\claude.exe","$env:LOCALAPPDATA\Microsoft\WinGet\Links\claude.exe","$env:APPDATA\npm\claude.cmd") {
    Add-Exe $path
    Test-Case ((Find-Cli 'claude') -eq $path) "Finds a standalone install at $($path.Substring($box.Length+1))" (Find-Cli 'claude')
  }
  $onPath=Join-Path $box 'custom bin\claude.exe'
  Add-Exe $onPath
  $env:Path+=";$privateDir;"+(Split-Path $onPath)
  Test-Case ((Find-Cli 'claude') -eq $onPath) 'PATH wins over standard folders' (Find-Cli 'claude')
  foreach ($name in 'APPDATA','LOCALAPPDATA','Path') { [Environment]::SetEnvironmentVariable($name,$savedEnv[$name]) }

  Write-Host '== Project memory continuity'
  $node=Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (!(Test-Path "$root\memory.cjs") -or !(Test-Path "$root\memory.ps1") -or !(Get-Command Invoke-ProjectMemory -ErrorAction SilentlyContinue) -or !$node) {
    $pendingChecks.Add('Project memory continuity')
    Write-Host 'PENDING Project memory needs memory.cjs, memory.ps1, the office action and Node 24.'
  } else {
    & git init -q $one
    & git -C $one -c user.email=fixture@example.invalid -c user.name=Fixture -c commit.gpgsign=false commit --allow-empty -qm fixture
    Require ($LASTEXITCODE -eq 0) 'could not create the fixture repository'
    $tree=(New-OfficeWorktree $one 'claude').cwd
    $env:USERPROFILE=$box
    # Read the way the receiving agent is told to: the read-only CLI, from its project folder.
    function Read-Notes($cwd,[string[]]$words) {
      Push-Location -LiteralPath $cwd
      try { return ((& $node.Source --no-warnings "$root\memory.cjs" @words) | ConvertFrom-Json) } finally { Pop-Location }
    }
    $homeSeen=& $node.Source -p "require('os').homedir()"
    Require ($homeSeen -eq $box) 'memory CLI would use the real profile'
    foreach ($from in 'codex','claude') {
      $to=if ($from -eq 'codex') { 'claude' } else { 'codex' }
      $body="Checkpoint written by $from"
      $saved=Act @{action='memory';op='save';cwd=$one;kind='Checkpoint';source=$from;title="From $from";body=$body;days=7}
      Require $saved.ok "memory save: $($saved.message)"
      $note=@((Read-Notes $one 'list').notes | Where-Object id -eq $saved.id)
      $read=Read-Notes $one 'read',$saved.id
      Test-Case ($note.Count -eq 1 -and $note[0].source -eq $from -and $read.note.body -eq $body) "Checkpoint from $from is readable by $to in the same project"
      Test-Case (!@((Read-Notes $tree 'list').notes).Count -and !(Read-Notes $tree 'read',$saved.id).ok) "Checkpoint from $from stays out of a worktree"
      Test-Case (!@((Read-Notes $two 'list').notes).Count) "Checkpoint from $from stays out of the same basename elsewhere"
      # Capture the exact prompt given to a local stand-in for each provider CLI.
      $capture=Join-Path $box 'prompt.txt'
      $fake=Join-Path $box 'stand-in.ps1'
      [IO.File]::WriteAllText($fake,'[IO.File]::WriteAllText("$PSScriptRoot\prompt.txt",[Console]::In.ReadToEnd()); "ok"')
      function Find-Cli($name) { return $fake }
      $null=Get-Agents
      $reply=Act @{action='review';id=$lead;mode='fresh';source=$to;brief=$true;criteria='Fixture criteria'}
      Require ($reply.ok -and $launches[0].process.WaitForExit(15000)) "fresh review: $($reply.message)"
      Update-Launches @()
      $prompt=[IO.File]::ReadAllText($capture)
      [IO.File]::Delete($capture)
      Test-Case ($prompt -match 'Fixture criteria' -and $prompt -notmatch "Checkpoint written|From $from|Lead fixture task") "Fresh $to review receives no checkpoint or task"
    }
    $clock=@'
const {memory}=require(process.argv[1]);const [dir,cwd,days]=process.argv.slice(2);
console.log(memory(dir,{op:'list',cwd},Date.now()+days*864e5).notes.length);
'@
    $counts=foreach ($days in 6,8) { & $node.Source --no-warnings -e $clock "$root\memory.cjs" $state $one $days }
    Test-Case (($counts -join ',') -eq '2,0') 'Checkpoints expire after their retention period' ($counts -join ',')
  }

  Write-Host "`nFixture results only. $($failures.Count) failed, $($pendingChecks.Count) pending."
  if ($failures.Count) { throw "Failed checks:`n  $($failures -join "`n  ")" }
} finally {
  foreach ($name in $savedEnv.Keys) { [Environment]::SetEnvironmentVariable($name,$savedEnv[$name]) }
  foreach ($proc in $started) {
    if (!$proc.HasExited) { $proc.Kill(); $proc.WaitForExit() }
    $proc.Dispose()
  }
  if ((Split-Path $box -Leaf) -match '^CrewfloorInterop-[a-f0-9]{32}$' -and (Test-Path -LiteralPath $box) -and (Resolve-Path -LiteralPath $box).Path -eq $box) {
    Remove-Item -LiteralPath $box -Recurse -Force -ErrorAction Continue # Never hides why the suite stopped.
  }
}
