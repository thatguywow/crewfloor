$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path $PSScriptRoot) 'git-jobs.ps1')
function Assert-Diff($condition,$why) { if (!$condition) { throw $why } }
function Wait-Preview($request) {
  Assert-Diff ($request.pending -and $request.ok -and $request.key) 'Preview did not return a job key'
  $timer = [Diagnostics.Stopwatch]::StartNew()
  do {
    $result = Get-OfficeDiff $request.key
    if (!$result.pending) { return $result }
    Start-Sleep -Milliseconds 20
  } while ($timer.Elapsed.TotalSeconds -lt 15)
  throw 'Preview did not finish'
}

$temp = [IO.Path]::GetTempPath()
$fixture = Join-Path $temp "office-diff-$([guid]::NewGuid().ToString('N'))"
$repo = Join-Path $fixture 'repo [1] & co'
[void][IO.Directory]::CreateDirectory($repo)
try {
  Assert-Diff (!(Get-OfficeDiff 'unknown').ok) 'Unknown key accepted'
  Assert-Diff (!(Wait-Preview (Start-OfficeDiff $repo)).ok) 'Non-repository accepted'
  git init -q $repo
  Assert-Diff ($LASTEXITCODE -eq 0) 'Could not create fixture repo'
  git -C $repo config core.autocrlf false
  git -C $repo config diff.external missing-diff-command
  git -C $repo config diff.fixture.textconv missing-conversion-command
  [IO.File]::WriteAllText("$repo\.gitattributes","*.txt diff=fixture`n")
  [IO.File]::WriteAllText("$repo\change.txt","staged version`n")
  git -C $repo add change.txt
  Assert-Diff ($LASTEXITCODE -eq 0) 'Could not stage fixture'
  [IO.File]::WriteAllText("$repo\change.txt","unstaged version`n")
  [IO.File]::WriteAllText("$repo\untracked.txt",'never include this body')
  $request = Start-OfficeDiff $repo 'branch' 'fixture'
  $result = Wait-Preview $request
  Assert-Diff ($result.ok -and $result.branch -eq 'branch' -and $result.cwd -eq $repo) "Preview failed: $($result.message)"
  Assert-Diff ($result.diff -match '(?s)## Staged.*\+staged version.*## Unstaged.*\+unstaged version') 'Missing patch'
  Assert-Diff ($result.diff -match 'untracked.txt' -and $result.diff -notmatch 'never include') 'Untracked scope'
  Assert-Diff ((Get-OfficeDiff $request.key).diff -eq $result.diff) 'Repeat poll lost result'
  $script:officeDiffs[$request.key].control.clock = @{Elapsed=[TimeSpan]::FromSeconds(61)}
  Assert-Diff (!(Get-OfficeDiff $request.key).ok) 'Expired result retained'
  [IO.File]::WriteAllText("$repo\change.txt",('x' * 1048576))
  $large = Wait-Preview (Start-OfficeDiff $repo)
  Assert-Diff ($large.ok -and $large.diff.Length -lt 24500 -and $large.diff.EndsWith('(truncated)')) 'Missing output bound'

  # Hold the worker independently of Git speed to check polling and concurrency.
  $original = $script:officeDiffWorker
  $script:officeDiffWorker = {
    param($cwd,$branch,$project,$control)
    while (!$control.cancel -and $control.clock.Elapsed.TotalSeconds -lt 5) { Start-Sleep -Milliseconds 20 }
    @{ok=$false;pending=$false}
  }
  $first = Start-OfficeDiff $repo
  $second = Start-OfficeDiff $repo
  Assert-Diff ((Get-OfficeDiff $first.key).pending -and $second.pending) 'Preview blocked server'
  Assert-Diff (!(Start-OfficeDiff $repo).ok) 'Too many concurrent previews'
  Close-OfficeDiffs
  Assert-Diff (!(Get-OfficeDiff $first.key).ok -and !$script:officeDiffs.Count) 'Preview survived shutdown'
  $script:officeDiffWorker = $original
  $expired = & $original $repo '' 'fixture' @{clock=@{ElapsedMilliseconds=10001}}
  Assert-Diff (!$expired.ok -and $expired.message -match 'timed out') 'Deadline not enforced'
  Write-Host 'Passed asynchronous Git status, patch scope, output limits, concurrency, timeout and shutdown.'
} finally {
  Close-OfficeDiffs
  $resolved = (Resolve-Path -LiteralPath $fixture).Path
  if ($resolved -eq $fixture -and [IO.Path]::GetDirectoryName($resolved) -eq $temp.TrimEnd('\') -and [IO.Path]::GetFileName($resolved) -match '^office-diff-[0-9a-f]{32}$') {
    Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction Continue # Never hides why the suite stopped.
  }
}
