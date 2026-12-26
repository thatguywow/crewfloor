# Keep previews in memory. Only the server runspace owns the job table.
$script:officeDiffs = @{}
$script:officeDiffWorker = {
  param($cwd,$branch,$project,$control)
  $ErrorActionPreference = 'Stop'
  function Check-Deadline {
    if ($control.cancel -or $control.clock.ElapsedMilliseconds -ge 10000) {
      throw 'Git preview timed out.'
    }
  }
  function Read-Preview($command,$limit) {
    Check-Deadline
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $git.Source
    $start.WorkingDirectory = $cwd
    $start.Arguments = "--no-pager --no-optional-locks -c core.fsmonitor=false -c color.ui=false $command"
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.EnvironmentVariables['GIT_TERMINAL_PROMPT'] = '0'
    $start.RedirectStandardInput = $start.RedirectStandardOutput = $start.RedirectStandardError = $true
    $start.StandardOutputEncoding = $start.StandardErrorEncoding = [Text.Encoding]::UTF8
    $p = [Diagnostics.Process]::Start($start)
    try {
      $p.StandardInput.Close()
      # Read both pipes concurrently. Even a single huge line must fit a fixed buffer.
      $output = [char[]]::new($limit + 1)
      $errors = [char[]]::new(2049)
      $stdout = $p.StandardOutput.ReadBlockAsync($output,0,$output.Length)
      $stderr = $p.StandardError.ReadBlockAsync($errors,0,$errors.Length)
      while ($true) {
        Check-Deadline
        if ($stderr.IsCompleted -and $stderr.Result -eq $errors.Length) {
          throw ([string]::new($errors,0,2048) + '... (truncated)')
        }
        if ($stdout.IsCompleted -and $stdout.Result -gt $limit) {
          if ([char]::IsHighSurrogate($output[$limit-1])) { $limit-- }
          return [string]::new($output,0,$limit) + "`n... (truncated)"
        }
        if (!$stdout.IsCompleted) { [void]$stdout.Wait(50) }
        elseif (!$stderr.IsCompleted) { [void]$stderr.Wait(50) }
        elseif ($p.WaitForExit(50)) { break }
      }
      if ($p.ExitCode) {
        if ($stderr.Result) { throw ([string]::new($errors,0,$stderr.Result).Trim()) }
        throw "Git exited with code $($p.ExitCode)."
      }
      return [string]::new($output,0,$stdout.Result).TrimEnd([char[]]"`r`n")
    } finally {
      # Git for Windows can proxy a child git.exe. Close the read ends explicitly
      # so truncation also releases writers blocked on the inherited pipes.
      $p.StandardOutput.Close()
      $p.StandardError.Close()
      try { if (!$p.HasExited -and !$p.WaitForExit(100)) { $p.Kill() } } catch {}
      $p.Dispose()
    }
  }
  try {
    if (![IO.Directory]::Exists($cwd)) { throw 'Folder not found.' }
    $git = Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$git) { throw 'git not found on PATH.' }
    $flags = '--no-ext-diff --no-textconv --no-color'
    $status = Read-Preview 'status -sb' 4096
    $stat = Read-Preview "diff $flags --stat" 4096
    $staged = Read-Preview "diff $flags --cached" 16000
    $patch = "## Staged`n$staged`n`n## Unstaged`n"
    if ($patch.Length -ge 16000) {
      $end = if ([char]::IsHighSurrogate($patch[15999])) { 15999 } else { 16000 }
      $patch = $patch.Substring(0,$end) + "`n... (truncated)"
    } else { $patch += Read-Preview "diff $flags" (16000-$patch.Length) }
    @{ok=$true;pending=$false;message="Loaded git diff for $project.";branch=$branch;cwd=$cwd
      diff="$status`n`n$stat`n`n$patch"}
  } catch {
    @{ok=$false;pending=$false;message=$_.Exception.Message;diff=''}
  }
}

function Update-OfficeDiffs {
  foreach ($key in @($script:officeDiffs.Keys)) {
    $job = $script:officeDiffs[$key]
    if ($job.result) {
      if ($job.control.clock.Elapsed.TotalSeconds -ge 60) { $script:officeDiffs.Remove($key) }
    } elseif ($job.handle.IsCompleted) {
      try { $job.result = $job.worker.EndInvoke($job.handle)[0] }
      catch { $job.result = @{ok=$false;pending=$false;message='Git preview failed.';diff=''} }
      finally {
        $job.worker.Dispose()
        $job.worker = $job.handle = $null
        $job.control.clock.Restart()
      }
    }
  }
}

function Start-OfficeDiff([string]$cwd,[string]$branch,[string]$project='project') {
  Update-OfficeDiffs
  if (@($script:officeDiffs.Values | Where-Object worker).Count -ge 2) {
    return @{ok=$false;pending=$false;message='Git previews are busy. Try again shortly.';diff=''}
  }
  if ($script:officeDiffs.Count -ge 16) {
    $oldest = $script:officeDiffs.Values | Where-Object result | Sort-Object { $_.control.clock.Elapsed } -Descending | Select-Object -First 1
    $script:officeDiffs.Remove($oldest.key)
  }
  $key = [guid]::NewGuid().ToString('N')
  $control = [hashtable]::Synchronized(@{clock=[Diagnostics.Stopwatch]::StartNew();cancel=$false})
  $worker = [powershell]::Create()
  try {
    [void]$worker.AddScript($script:officeDiffWorker.ToString()).AddArgument($cwd).AddArgument($branch).AddArgument($project).AddArgument($control)
    $handle = $worker.BeginInvoke()
    $script:officeDiffs[$key] = @{key=$key;worker=$worker;handle=$handle;control=$control}
    return @{ok=$true;pending=$true;key=$key}
  } catch {
    $worker.Dispose()
    return @{ok=$false;pending=$false;message='Could not start Git preview.';diff=''}
  }
}

function Get-OfficeDiff([string]$key) {
  Update-OfficeDiffs
  $job = $script:officeDiffs[$key]
  if (!$job) { return @{ok=$false;pending=$false;message='Git preview expired or unknown.';diff=''} }
  if ($job.result) { return $job.result }
  return @{ok=$true;pending=$true;key=$key}
}

function Close-OfficeDiffs {
  foreach ($job in $script:officeDiffs.Values) { $job.control.cancel = $true }
  foreach ($job in $script:officeDiffs.Values) { if ($job.worker) { $job.worker.Dispose() } }
  $script:officeDiffs.Clear()
}
