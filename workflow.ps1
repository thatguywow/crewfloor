# Local only. One server owns the queue, recent events and verification schedule.
$workflowPath=Join-Path $state 'workflow.json'
function Read-Workflow {
  $w=@{tasks=@();events=@();watched=@();serial=0;revision=0}
  if (Test-Path -LiteralPath $workflowPath) {
    try {
      $raw=[IO.File]::ReadAllText($workflowPath) | ConvertFrom-Json -ErrorAction Stop
      if ($null -eq $raw.serial) { throw 'Invalid workflow' }
      foreach ($field in 'tasks','events','watched','serial','revision') { $w[$field]=$raw.$field }
    } catch { $w.problem='Saved workflow unreadable. Check workflow.json before restarting.' }
  }
  return $w
}
$workflow=Read-Workflow
$observed=@{}
$verifyDue=@{}
# Shared by concurrent turns in the same folder. Baselines and path lists stay in memory.
$baselines=@{}
$activeFolders=@{}
$coverage=@{}
function Get-CheckBaseline($folder) {
  try { return Get-OfficeInventory $folder } catch { return $null }
}
$nextObservation=[DateTime]::MinValue

function Save-Workflow {
  if ($workflow.problem) { return $false }
  try {
    $workflow.revision++
    $data=ConvertTo-Json -InputObject $workflow -Depth 7 -Compress -ErrorAction Stop
    [IO.File]::WriteAllText("$workflowPath.tmp",$data,$utf8NoBom)
    if ([IO.File]::Exists($workflowPath)) { [IO.File]::Replace("$workflowPath.tmp",$workflowPath,[NullString]::Value) }
    else { [IO.File]::Move("$workflowPath.tmp",$workflowPath) }
    return $true
  } catch {
    $workflow.problem='Cannot save workflow. Check local disk access and restart the office.'
    Write-Log "Workflow save: $($_.Exception.Message)"
    return $false
  }
}

function Add-OfficeEvent($cwd,$kind,$who,$summary,$run='') {
  if (!$cwd -or $workflow.problem) { return }
  $row=@{ts=[DateTime]::UtcNow.ToString('o');cwd=$cwd;kind=$kind;agent=$who;summary=$summary;run=$run}
  $workflow.events=@($row)+@($workflow.events | Select-Object -First 199)
}

function Change-Workflow($q) {
  if ($workflow.problem) { return @{ok=$false;message=$workflow.problem} }
  $op=$q.op
  $cwd="$($q.cwd)"
  $id=0
  if ($op -in 'watch','add' -and @(Get-LocalFolders) -notcontains $cwd) {
    return @{ok=$false;message='Pick a known folder.'}
  }
  if ($op -eq 'watch') {
    if ($q.enabled -isnot [bool]) { return @{ok=$false;message='Choose on or off.'} }
    $workflow.watched=@($workflow.watched | Where-Object { $_ -ne $cwd })
    if ($q.enabled) { $workflow.watched+=@($cwd) } else { $verifyDue.Remove($cwd); $baselines.Remove($cwd); $coverage.Remove($cwd) }
    Add-OfficeEvent $cwd 'setting' 'Director' $(if ($q.enabled) {'Automatic checks enabled'} else {'Automatic checks disabled'})
  } elseif ($op -eq 'clear') {
    $workflow.events=@()
    $coverage.Clear()
  } elseif ($op -eq 'add') {
    if ($workflow.tasks.Count -ge 120) { return @{ok=$false;message='Queue full. Remove finished tasks.'} }
    $role="$($q.role)"
    $text="$($q.text)".Trim()
    if (!$text -or $text.Length -gt 1200 -or $role -cnotin 'Scout','Lint','Relay','Lens','Testing','Frontend','Documentation','Architecture','General') {
      return @{ok=$false;message='Check the task length and role.'}
    }
    $dep=[int]$q.depends
    if ($dep -and $dep -notin $workflow.tasks.id) { return @{ok=$false;message='Dependency no longer exists.'} }
    $workflow.serial++
    $id=$workflow.serial
    $origin=if ("$($q.origin)" -match '^([a-f0-9]{32}|lens-\d+)$') { "$($q.origin)" } else { '' }
    $workflow.tasks+=@(@{id=$id;role=$role;cwd=$cwd;text=$text;depends=$dep;origin=$origin;handoff=($role -eq 'General' -and $q.handoff -is [bool] -and $q.handoff);accepted=$false;run='';receipt=''})
    Add-OfficeEvent $cwd 'task' $role "Task #$id queued"
  } else {
    $id=[int]$q.id
    $t=$workflow.tasks | Where-Object { $_.id -eq $id } | Select-Object -First 1
    if (!$t) { return @{ok=$false;message='Task no longer exists.'} }
    if ($op -eq 'remove') {
      if ($workflow.tasks | Where-Object { $_.depends -eq $id -and !$t.accepted }) {
        return @{ok=$false;message='Remove dependent tasks first or accept this one.'}
      }
      foreach ($child in $workflow.tasks) { if ($child.depends -eq $id) { $child.depends=0 } }
      $workflow.tasks=@($workflow.tasks | Where-Object { $_.id -ne $id })
      Add-OfficeEvent $t.cwd 'task' $t.role "Task #$id removed"
    } elseif ($t.accepted -or ($t.depends -and !($workflow.tasks | Where-Object { $_.id -eq $t.depends -and $_.accepted }))) {
      return @{ok=$false;message='This task is closed or blocked.'}
    } elseif ($op -eq 'link') {
      $run="$($q.run)"
      if ($t.role -eq 'Lens' -and $run -match '^lens-\d+$') {
        Add-OfficeEvent $t.cwd 'check' 'Lens' "Layout checked for task #$id" $run
      } elseif (!($launches | Where-Object { $_.view.key -eq $run -and $_.view.role -eq $t.role -and $_.view.cwd -eq $t.cwd })) {
        return @{ok=$false;message='Run does not match this task.'}
      }
      $t.run=$run
      $t.receipt=''
    } elseif ($op -eq 'accept') {
      if ($t.run -ne "$($q.run)") { return @{ok=$false;message='Result changed. Review it again.'} }
      if ($t.role -in 'Scout','Lint','Relay') {
        $job=$launches | Where-Object { $_.view.key -eq $t.run } | Select-Object -First 1
        $v=$job.view
        if (!$job.closed -or $v.scoped -or !$v.report -or !$v.checked -or $v.issues -or $v.limited -or $v.snapshot.limited -or $v.snapshot.changed.Count) {
          return @{ok=$false;message='A complete, clean result is required. Verify again.'}
        }
        if ($v.role -ne 'Relay') {
          $current=Get-CheckBaseline $v.cwd
          if (!$current -or $current.limited -or !$job.verified -or @(Compare-OfficeInventory $job.verified $current).Count) {
            return @{ok=$false;message='Source files changed or could not be verified. Run this check again.'}
          }
        }
        $t.receipt=$v.summary
      }
      $t.accepted=$true
      Add-OfficeEvent $t.cwd 'task' $t.role "Task #$id accepted" $t.run
    } else { return @{ok=$false;message='Unknown workflow action.'} }
  }
  if (!(Save-Workflow)) { return @{ok=$false;message=$workflow.problem} }
  return @{ok=$true;id=$id;revision=$workflow.revision;tasks=$workflow.tasks;watched=$workflow.watched}
}

function Observe-OfficeTurns($agents) {
  $now=[DateTime]::UtcNow
  $script:nextObservation=$now.AddSeconds(6)
  $seen=@{}
  $active=@{}
  $dirty=$false
  foreach ($a in $agents) {
    if (!$a.cwd -or $a.internal -or $a.source -notin 'codex','claude') { continue }
    $key=$a.id
    $phase=if ($a.kind -in 'done','quiet','wait') { $a.kind } else { 'working' }
    if ($phase -ne 'done' -and $workflow.watched -contains $a.cwd) {
      $active[$a.cwd]=$true
      if (!$baselines.ContainsKey($a.cwd)) { $baselines[$a.cwd]=Get-CheckBaseline $a.cwd }
    }
    $prev=$observed[$key]
    $seen[$key]=$phase
    if ($phase -eq $prev -or (!$prev -and $phase -in 'done','quiet')) { continue }
    # Store only an opaque session suffix, never a title derived from the prompt.
    $label=if ($a.sub) { 'Subagent' } elseif ($a.source -eq 'codex') { 'Codex' } else { 'Claude' }
    $label+=' '+$a.sessionKey.Substring([Math]::Max(0,$a.sessionKey.Length-6))
    $summary=switch ($phase) {
      'working' { if ($prev -and $prev -ne 'done') { 'Work resumed' } else { 'Work observed' } }
      'quiet' { 'No recent signal' }
      'wait' { 'Needs attention' }
      'done' {
        if ($a.now -in 'Turn aborted','Turn failed','Stopped by you') { $a.now }
        else {
          if ($workflow.watched -contains $a.cwd) { $verifyDue[$a.cwd]=$now.AddSeconds(4) }
          'Turn finished'
        }
      }
    }
    Add-OfficeEvent $a.cwd $phase $label $summary
    $dirty=$true
  }
  $script:activeFolders=$active
  foreach ($folder in @($baselines.Keys)) {
    if (!$active[$folder] -and !$verifyDue.ContainsKey($folder)) { $baselines.Remove($folder) }
  }
  $script:observed=$seen
  if ($dirty) { [void](Save-Workflow) }
}

function Invoke-DueChecks {
  foreach ($cwd in @($verifyDue.Keys)) {
    if ($verifyDue[$cwd] -gt [DateTime]::UtcNow) { continue }
    if ($workflow.watched -notcontains $cwd) { $verifyDue.Remove($cwd); continue }
    if ($launches | Where-Object { !$_.closed -and $_.view.role -and $_.view.cwd -eq $cwd }) {
      $verifyDue[$cwd]=[DateTime]::UtcNow.AddSeconds(3)
      continue
    }
    $verifyDue.Remove($cwd)
    $after=Get-CheckBaseline $cwd
    $plan=Get-ChangePlan $baselines[$cwd] $after
    if ($activeFolders[$cwd]) { $baselines[$cwd]=$after } else { $baselines.Remove($cwd) }
    $note=if ($plan.fallback) { 'Missing baseline, full checks requested' }
      elseif (!$plan.changed.Count -and !$plan.removed.Count) { 'No file changes detected' }
      else { "$($plan.changed.Count) changed, $($plan.removed.Count) removed, $($plan.unsupported.Count) outside checks" }
    if ($plan.headChanged) { $note+=' / HEAD moved' }
    if ($plan.limited) { $note+=' / partial inventory' }
    $note+=if ($plan.roles.Count) { ' / '+($plan.roles -join ' + ') } else { ' / checks skipped' }
    $receipt=@{cwd=$cwd;ts=[DateTime]::UtcNow.ToString('o');summary=$note;run=@{};failed=@()
      changed=@($plan.changed | Select-Object -First 30);removed=@($plan.removed | Select-Object -First 30)
      outside=@($plan.unsupported | Select-Object -First 30);limited=$plan.limited;fallback=$plan.fallback
      markers=@($plan.paths.Scout | Where-Object { $_ -notin $plan.paths.Lint } | Select-Object -First 30)
      syntax=@($plan.paths.Lint | Select-Object -First 30)}
    $coverage[$cwd]=$receipt
    Add-OfficeEvent $cwd 'plan' 'Director' $note
    foreach ($role in $plan.roles) {
      $reply=Start-LocalCheck @{cwd=$cwd;role=$role;automatic=$true} $plan.paths[$role]
      if ($reply.ok) { $receipt.run[$role]=$reply.key }
      else { $receipt.failed+=$role; Add-OfficeEvent $cwd 'failed' $role 'Automatic check could not start' }
    }
    [void](Save-Workflow)
  }
}
