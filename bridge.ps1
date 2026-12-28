# User controls for the agent bridge. Launches start only from an approval given in the dashboard.
# Messages, task text and provider roles are data and never decide whether something may run.
$bridgeStarted=[Diagnostics.Process]::GetCurrentProcess().StartTime.ToFileTimeUtc()
$bridge=@{owner="$PID-$bridgeStarted"; recovered=$false; waiting=$true; next=[DateTime]::MinValue; stamp=''; full=[DateTime]::MinValue; blocked=@{}; notices=@(); noticeStamp=''; noticeNext=[DateTime]::MinValue; jobs=[Collections.ArrayList]::new()}
$bridgeFields=@{
  setup=@(); list=@(); connect=@('agents'); disconnect=@(); enable=@('agents'); disable=@(); revoke=@('task')
  remind=@('task','revision','role'); start=@('lead','worker','brief'); standby=@('mode')
  grant=@('task','revision','runs','minutes','usd','resume'); lead=@('task','revision','lead'); cancel=@('task','revision')
}

function Invoke-ProjectBridge($q) {
  $op="$($q.op)"
  if ($q.op -isnot [string] -or !$bridgeFields.ContainsKey($op)) { return @{ok=$false;message='Unknown bridge action.'} }
  if ($q.cwd -isnot [string] -or @(Get-LocalFolders) -notcontains $q.cwd) { return @{ok=$false;message='Pick a known local project.'} }
  # Copy named fields only. Internal operations such as claim are not reachable from the browser.
  $request=@{op=$op;cwd=$q.cwd}
  foreach ($field in $bridgeFields[$op]) { $request[$field]=$q.$field }
  if ($op -eq 'remind') {
    if ($q.role -isnot [string] -or $q.role -cnotin 'claude','codex') { return @{ok=$false;message='Refresh the bridge.'} }
    $target=Find-ReminderSession $q.role $q.cwd
    if (!$target) { return @{ok=$false;message='No active session can take this reminder. Open the agent in this folder and ask it to check Crewfloor.'} }
  }
  # Connecting writes several files and asks Git about them. It must not be stopped halfway on a slow PC.
  $reply=Invoke-NodeWorker 'bridge.cjs' 'Agent bridge' $request $(if ($op -in 'connect','disconnect') { 10000 } else { $workerLimit })
  if (!$reply.ok) { return @{ok=$false;message=$reply.message} }
  if ($op -eq 'remind') {
    try { Queue-BridgeNotice $target 'A shared task is waiting. Check Crewfloor at your next stopping point.' }
    catch { return @{ok=$false;message='Could not queue the reminder. Ask the agent to check Crewfloor in this folder.'} }
    return @{ok=$true;message='Reminder queued for the next tool result. No run started.'}
  }
  if ($op -eq 'list') {
    $tasks=@($reply.tasks)
    $targets=@{}
    foreach ($task in $tasks) {
      $task | Add-Member blocked "$($bridge.blocked[$task.id])"
      if ($task.recovery -and !$task.recovery.remindedAt) {
        $role=$task.waiting_for
        if (!$targets.ContainsKey($role)) { $targets[$role]=[bool](Find-ReminderSession $role $q.cwd) }
        $task.recovery | Add-Member canRemind $targets[$role]
      }
    }
    return @{ok=$true;enabled=$reply.enabled;configured=$reply.configured;seen=$reply.seen;listening=$reply.listening;listeningUntil=$reply.listeningUntil;standby=$reply.standby;crew=@($reply.crew);tasks=$tasks}
  }
  if ($op -eq 'setup') { return @{ok=$true;codex=$reply.codex;claude=$reply.claude;opencode=$reply.opencode;wake=$reply.wake} }
  if ($op -eq 'start') { return @{ok=$true;worker=$reply.worker;heard=$reply.heard} }
  if ($op -in 'connect','disconnect') { return @{ok=$true;changed=@($reply.changed);notes=@($reply.notes)} }
  if ($op -eq 'grant') { $bridge.waiting=$true; $bridge.stamp=''; $bridge.next=[DateTime]::MinValue }
  return @{ok=$true}
}

function Set-BridgeRun($id,$status,$detail='') {
  $reply=Invoke-NodeWorker 'bridge.cjs' 'Agent bridge' @{op='run';id=$id;status=$status;detail=$detail}
  if (!$reply.ok) {
    $bridge.recovered=$false
    Write-Log "Bridge run ${status}: $($reply.message)"
  }
  return $reply
}

# A listener takes priority over newer leads in the same folder. Otherwise prefer the newest lead.
function Find-BridgeSession($source,$cwd) {
  return (Get-Agents | Where-Object { $_.source -eq $source -and $_.cwd -eq $cwd -and !$_.sub } |
    Sort-Object @{Expression={ $_.listening -or $_.mayListen };Descending=$true}, { $_.age } | Select-Object -First 1)
}

function Find-ReminderSession($source,$cwd) {
  $lead=Find-BridgeSession $source $cwd
  if ($lead -and $lead.hooked -and !$lead.listening -and !$lead.mayListen -and $lead.kind -notin 'done','quiet','wait') { return $lead }
}

# This channel carries fixed notifications, never peer text or user instructions.
function Queue-BridgeNotice($lead,$body) {
  $ErrorActionPreference='Stop'
  $path=Join-Path $state "$($lead.sessionKey).notice"
  if ([IO.File]::GetLastWriteTimeUtc($path) -lt [DateTime]::UtcNow.AddMinutes(-5)) { [IO.File]::Delete($path) }
  [IO.File]::AppendAllText($path,"[Automatic Crewfloor notice, not typed by the user.] $body`n",$utf8NoBom)
}

function Start-BridgeRun($run) {
  if (@(Get-LocalFolders) -notcontains $run.cwd) { [void](Set-BridgeRun $run.id 'failed' 'Project folder is no longer known.'); return }
  $session=$null
  if ($run.resume) { $lead=Find-BridgeSession $run.provider $run.cwd }
  # Confirm before telling a session that the user approved something, and before starting anything.
  $begin=Invoke-NodeWorker 'bridge.cjs' 'Agent bridge' @{op='begin';id=$run.id;owner=$bridge.owner}
  if (!$begin.ok) { $bridge.recovered=$false; return }
  if (!$begin.go) { return }
  if ($run.resume) {
    if ($lead.listening -or $lead.mayListen) {
      [void](Set-BridgeRun $run.id 'nudged' 'A session is listening in this folder. Nothing was started.')
      return
    }
    if ($lead -and $lead.hooked -and $lead.kind -notin 'done','quiet') {
      try { Queue-BridgeNotice $lead "Shared task $($run.task) is waiting. Use the crewfloor check tool to read it." }
      catch { [void](Set-BridgeRun $run.id 'failed' 'Could not queue a notice for the open session.'); return }
      [void](Set-BridgeRun $run.id 'nudged' 'Notice queued for the open session. Nothing was started.')
      return
    }
    if ($lead -and $lead.kind -eq 'done') { $session=[regex]::Match($lead.sessionKey,'[0-9a-f]{8}-[0-9a-f-]{27}$').Value }
  }
  $problem=Run $run.provider $run.cwd $session $run.prompt '' '' '' $false ([int]$run.minutes) ([double]$run.usd)
  if ($problem) { [void](Set-BridgeRun $run.id 'failed' $problem); return }
  $launches[0].view.bridge=$run.task
  [void]$bridge.jobs.Add(@{id=$run.id;job=$launches[0]})
  Add-OfficeEvent $run.cwd 'launch' $run.provider 'Approved bridge run started' $launches[0].view.key
}

# Tell an open session once that something is waiting. This starts nothing and carries no text from the other agent.
function Send-BridgeNotices {
  $stamp=@('bridge.sqlite','peer.sqlite' | ForEach-Object { [IO.File]::GetLastWriteTimeUtc((Join-Path $state $_)).Ticks }) -join ','
  if ($stamp -ne $bridge.noticeStamp) {
    $reply=Invoke-NodeWorker 'bridge.cjs' 'Agent bridge' @{op='notices'}
    if (!$reply.ok) { return }
    $bridge.noticeStamp=$stamp
    $bridge.notices=@($reply.notices | Where-Object { $_ })
    $bridge.noticeNext=[DateTime]::MinValue
  }
  if (!$bridge.notices.Count -or [DateTime]::UtcNow -lt $bridge.noticeNext) { return }
  $bridge.noticeNext=[DateTime]::UtcNow.AddSeconds(10)
  $folders=@(Get-LocalFolders)
  foreach ($notice in $bridge.notices) {
    if ($folders -notcontains $notice.cwd) { continue }
    $lead=Find-BridgeSession $notice.role $notice.cwd
    if (!$lead -or !$lead.hooked -or $lead.listening -or $lead.mayListen -or $lead.kind -in 'done','quiet') { continue }
    # Record first. A lost notice is better than a repeated one.
    if (!(Invoke-NodeWorker 'bridge.cjs' 'Agent bridge' @{op='noticed';items=@($notice.items)}).ok) { continue }
    try { Queue-BridgeNotice $lead "Another agent or the user left $($notice.tasks) task(s) and $($notice.messages) message(s) for you in this project. Use the crewfloor check tool when you reach a good stopping point." }
    catch { Write-Log 'Could not queue the automatic bridge notice.' }
  }
}

function Step-Bridge {
  if ([DateTime]::UtcNow -lt $bridge.next) { return }
  $bridge.next=[DateTime]::UtcNow.AddSeconds(3)
  $file=Join-Path $state 'bridge.sqlite'
  if (![IO.File]::Exists($file)) { return }
  if (!$bridge.recovered) {
    # Reconcile on startup and after a lost worker reply. This step runs before
    # claiming anything, never between a reservation and registering its job.
    $active=Invoke-NodeWorker 'bridge.cjs' 'Agent bridge' @{op='active'}
    if (!$active.ok) { return }
    $activeIds=@($active.runs | ForEach-Object { $_.id })
    foreach ($entry in @($bridge.jobs)) {
      # The final result may already have committed before the worker timed out.
      if ($entry.job.closed -and $entry.id -notin $activeIds) { $bridge.jobs.Remove($entry) }
    }
    $tracked=@($bridge.jobs | ForEach-Object { $_.id })
    $settled=$true
    foreach ($run in @($active.runs)) {
      if ($run.owner -eq $bridge.owner) {
        if ($run.id -notin $tracked -and !(Set-BridgeRun $run.id 'unknown' 'Crewfloor lost confirmation of this run. Check the task before approving another run.').ok) { $settled=$false }
        continue
      }
      # Runs from a closed server ended with it. Leave other live servers alone.
      $id,$started="$($run.owner)" -split '-',2
      $live=$false
      try { $live=[Diagnostics.Process]::GetProcessById([int]$id).StartTime.ToFileTimeUtc() -eq [long]$started } catch {}
      if (!$live -and !(Set-BridgeRun $run.id 'unknown' 'Crewfloor closed during this run.').ok) { $settled=$false }
    }
    if (!$settled) { return } # Try again on the next step.
    $bridge.recovered=$true
  }
  $results=@{'Exited'='exited';'Failed'='failed';'Cancelled'='cancelled';'Timed out'='timed out'}
  foreach ($entry in @($bridge.jobs)) {
    if (!$entry.job.closed) { continue }
    $status=$results[$entry.job.view.status]
    if (!$status) { $status='unknown' }
    $reply=Set-BridgeRun $entry.id $status $entry.job.view.hint
    if (!$reply.ok) { return }
    if ($reply.unfinished) { $entry.job.view.hint='The run ended without finishing its shared task. Check the bridge setup and tool permissions.' }
    $bridge.jobs.Remove($entry)
  }
  # An approved run may message an open session itself, so it goes before the general notices.
  Start-ApprovedRun $file
  Send-BridgeNotices
}

function Start-ApprovedRun($file) {
  if (!$bridge.waiting) { return }
  # Start a worker only when the store changed, with an occasional full check.
  $stamp="$([IO.File]::GetLastWriteTimeUtc($file).Ticks)"
  if ($stamp -eq $bridge.stamp -and [DateTime]::UtcNow -lt $bridge.full) { return }
  $ready=@('claude','codex' | Where-Object { Find-Cli $_ })
  $reply=Invoke-NodeWorker 'bridge.cjs' 'Agent bridge' @{op='claim';ready=$ready;owner=$bridge.owner}
  if (!$reply.ok) { $bridge.recovered=$false; return }
  $bridge.full=[DateTime]::UtcNow.AddMinutes(1)
  $bridge.waiting=$reply.waiting
  $bridge.stamp=$stamp
  $bridge.blocked=@{}
  foreach ($item in @($reply.blocked)) { if ($item) { $bridge.blocked[$item.task]=$item.reason } }
  if ($reply.run) { $bridge.stamp=''; Start-BridgeRun $reply.run }
}
