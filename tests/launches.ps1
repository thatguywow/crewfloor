# Windows PowerShell. Use only disposable processes in a private folder.
$ErrorActionPreference='Stop'
. (Join-Path (Split-Path $PSScriptRoot) 'operations.ps1')
function Add-OfficeEvent {}
function Save-Workflow {}
function Add-Activity {}
function Chunk($path) {
  $stream=[IO.File]::Open($path,'Open','Read','ReadWrite')
  $reader=[IO.StreamReader]::new($stream)
  try { $reader.ReadToEnd() } finally { $reader.Dispose() }
}
function Assert-Launch($condition,$why) { if (!$condition) { throw $why } }

$box=Join-Path ([IO.Path]::GetTempPath()) "Crewfloor launches $([guid]::NewGuid().ToString('N'))"
$power=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$worker=Join-Path $box 'fixture worker.ps1'
$child=$null
function Start-Fixture($name,$mode='',$minutes=0) {
  $path=Join-Path $box "$name.prompt"
  [IO.File]::WriteAllText($path,"fixture $name")
  $line='-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+$worker+'" '+$name
  $exe=$power
  if ($name -eq 'parent') {
    # Exercise the extra command interpreter used by npm launchers.
    $exe=Join-Path $env:SystemRoot 'System32\cmd.exe'
    $line='/d /s /c ""'+$power+'" '+$line+'"'
  }
  Start-OwnedLaunch $exe $line $path 'codex' $box '' $mode '' $minutes
  return $launches[0]
}
function Wait-LaunchClosed($job) {
  for ($i=0;$i -lt 100 -and !$job.closed;$i++) { Update-Launches @(); Start-Sleep -Milliseconds 50 }
  Assert-Launch $job.closed "Process not closed: $($job.view | ConvertTo-Json)"
  for ($i=0;$i -lt 100 -and $job.leftover;$i++) { Start-Sleep -Milliseconds 50; Update-Launches @() }
  foreach ($suffix in '','.err','.out') {
    Assert-Launch (![IO.File]::Exists($job.path+$suffix)) 'Launch files retained'
  }
}
try {
  [void](New-Item $box -ItemType Directory)
  [IO.File]::WriteAllText($worker,@'
param($name)
if ($name -eq 'child') {
  [IO.File]::WriteAllText("$PSScriptRoot\child.id","$PID")
  Start-Sleep -Seconds 30
  exit
}
[Console]::WriteLine([Console]::In.ReadToEnd())
if ($name -eq 'normal') { exit 0 }
if ($name -eq 'failure') { [Console]::Error.WriteLine('401 fixture-private'); exit 3 }
if ($name -eq 'parent') {
  & "$PSHOME\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $PSCommandPath child
} else { Start-Sleep -Seconds 30 }
'@)

  foreach ($v in $null,0,1,([long]240)) { Assert-Launch (Test-LaunchLimit $v) "Rejected valid limit $v" }
  foreach ($v in -1,241,0.5,$true,'10',@(5),@{}) { Assert-Launch (!(Test-LaunchLimit $v)) "Accepted invalid limit $v" }
  Assert-Launch (!(Start-OfficeReview @{cwd=$box} @{mode='fresh';source='codex';timeoutMinutes=241}).ok) 'Invalid review accepted'

  $parent=Start-Fixture 'parent'
  $other=Start-Fixture 'timer' 'fresh' 1
  Assert-Launch ($parent.view.canCancel -and !$parent.deadline -and $other.view.deadline -and $other.view.timeoutMinutes -eq 1) 'Limit metadata'
  for ($i=0;$i -lt 150 -and ![IO.File]::Exists("$box\child.id");$i++) { Start-Sleep -Milliseconds 50 }
  $child=[Diagnostics.Process]::GetProcessById([int][IO.File]::ReadAllText("$box\child.id"))
  $null=$child.Handle
  Update-Launches @()
  Assert-Launch ($other.view.status -eq 'Reviewing') 'Premature timeout'
  foreach ($q in @{pid=$parent.process.Id},@{key='invalid'},@{key=@($parent.view.key)},@{key=[guid]::NewGuid().ToString('N')}) {
    Assert-Launch (!(Stop-OfficeLaunch $q).ok) 'Unexpected cancellation authority'
  }
  foreach ($mode in '','local') {
    Add-Launch $null '' 'codex' $box 'existing-session' $mode ''
    $external=$launches[0]
    Assert-Launch (!$external.view.canCancel -and !(Stop-OfficeLaunch @{key=$external.view.key}).ok) 'Non-owned launch was cancellable'
    $launches.RemoveAt(0)
  }

  $request=@{key=$parent.view.key}
  Assert-Launch (Stop-OfficeLaunch $request).ok 'Cancel failed'
  Assert-Launch (!(Stop-OfficeLaunch $request).ok) 'Duplicate cancellation accepted'
  Update-Launches @()
  Assert-Launch ($parent.view.status -eq 'Stopping' -and !$parent.view.canCancel -and !$child.HasExited) 'Missing grace period'
  $parent.forceAt=[DateTime]::MinValue
  Wait-LaunchClosed $parent
  Assert-Launch ($child.WaitForExit(2000) -and $parent.view.status -eq 'Cancelled' -and !(Stop-OfficeLaunch $request).ok) 'Cancelled tree or stale key'
  Assert-Launch (!$other.process.HasExited -and $other.view.canCancel) 'Independent launch interrupted'

  $other.deadline=[DateTime]::UtcNow.AddSeconds(-1)
  Update-Launches @()
  Assert-Launch ($other.view.status -eq 'Stopping' -and !$other.view.canCancel) 'Timeout not initiated'
  $other.forceAt=[DateTime]::MinValue
  Wait-LaunchClosed $other
  Assert-Launch ($other.view.status -eq 'Timed out' -and !$other.view.report) 'Timeout exposed a partial report'
  $normal=Start-Fixture 'normal' 'informed' 5
  Assert-Launch ($normal.process.WaitForExit(8000)) 'Normal fixture did not exit'
  Assert-Launch (!(Stop-OfficeLaunch @{key=$normal.view.key}).ok) 'Completed process still cancellable'
  Wait-LaunchClosed $normal
  Assert-Launch ($normal.view.status -eq 'Report ready' -and $normal.view.report -eq 'fixture normal' -and !$normal.view.canCancel) 'Review output or completion lost'
  # Files that something still holds are removed on a later pass.
  $held="$box\held.prompt"
  [IO.File]::WriteAllText($held,'x'); [IO.File]::WriteAllText("$held.out",'x')
  $lock=[IO.File]::Open("$held.out",'Open','Read','Read')
  $late=@{path=$held}
  try { Clear-LaunchFiles $late; Assert-Launch ($late.leftover -and ![IO.File]::Exists($held)) 'Held file not noticed' } finally { $lock.Dispose() }
  Clear-LaunchFiles $late
  Assert-Launch (!$late.leftover -and ![IO.File]::Exists("$held.out")) 'Held file kept after release'
  $failed=Start-Fixture 'failure'
  Wait-LaunchClosed $failed
  Assert-Launch ($failed.view.status -eq 'Failed' -and $failed.view.exitCode -eq 3 -and $failed.view.hint -match 'sign-in' -and $failed.view.hint -notmatch 'private') 'Failure details not redacted'
  # Closing the office releases its handles. Only opt-in timers should bind
  # a normal launch's lifetime to that of the server.
  foreach ($minutes in 0,1) {
    $name=if ($minutes) { 'timed' } else { 'normal' }
    $closing=Start-Fixture $name '' $minutes
    $closing.owner.Dispose()
    $closing.owner=$null
    try {
      Assert-Launch ($closing.process.WaitForExit(8000)) 'Launch remained active after timed server shutdown'
      if (!$minutes) {
        Assert-Launch ($closing.process.ExitCode -eq 0 -and [IO.File]::ReadAllText($closing.path+'.out') -match 'fixture normal') 'Unlimited launch interrupted at shutdown'
      }
    } finally { $closing.process.Dispose() }
  }
  Write-Host 'Passed owned tree cancellation, isolation, timeout, report, diagnostics, shutdown and cleanup checks.'
} finally {
  foreach ($job in $launches) {
    if ($job.owner) {
      try { $job.owner.Terminate(); [void]$job.process.WaitForExit(3000) } finally { $job.process.Dispose(); $job.owner.Dispose() }
    }
  }
  if ($child) { $child.Dispose() }
  if ((Split-Path $box -Leaf) -match '^Crewfloor launches [a-f0-9]{32}$' -and (Resolve-Path -LiteralPath $box).Path -eq $box) {
    # A stopped process can hold its files a moment longer. Cleanup must not hide the first error.
    for ($i=0;$i -lt 20 -and (Test-Path -LiteralPath $box);$i++) {
      try { Remove-Item -LiteralPath $box -Recurse -Force -ErrorAction Stop } catch { Start-Sleep -Milliseconds 250 }
    }
  }
}
