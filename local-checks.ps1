# Fixed local jobs. Reading project files never invokes their scripts, packages or builds.
param([ValidateSet('Scout','Lint','Relay')][string]$Role, [string]$PathsFile)

function Test-CheckPath($file,$role) {
  if ($role -eq 'Lint') { return $file -match '\.(ps1|psm1|json)$' }
  return $role -eq 'Scout' -and $file -match '\.(ps1|psm1|json|js|mjs|cjs|ts|jsx|tsx|css|html|py|go|rs|java|cs|cpp|h|yaml|yml|md|cmd|toml)$'
}

function Get-OfficeInventory($root) {
  $root = [IO.Path]::GetFullPath($root).TrimEnd('\') + '\'
  try { $plain=Test-PlainPath $root } catch { $plain=$false }
  if (!$plain) { return @{files=@{};unsupported=@{};limited=$true;commit='';reason='This folder or a parent is a reparse point or inaccessible. Choose an accessible local folder without links.'} }
  $queue = New-Object Collections.Generic.Queue[string]
  $queue.Enqueue($root)
  $files = @{}
  $unsupported = @{}
  $limited = $false
  $seen = 0
  while ($queue.Count) {
    $dir = $queue.Dequeue()
    try {
      foreach ($p in [IO.Directory]::EnumerateFileSystemEntries($dir)) {
        $seen++
        if ($seen -gt 3000 -or $files.Count -ge 500) { $limited=$true; break }
        $name = [IO.Path]::GetFileName($p)
        if ($name -match '^\.' -and $name -ne '.github') { continue }
        $attr = [IO.File]::GetAttributes($p)
        if ($attr -band [IO.FileAttributes]::ReparsePoint) { continue }
        if ($attr -band [IO.FileAttributes]::Directory) {
          if ($name -notin 'node_modules','vendor','dist','build','coverage','target','bin','obj','__pycache__','venv') {
            $queue.Enqueue($p)
          }
          continue
        }
        if ($name -match 'secret|credential|password|token|^auth\.json$|^package-lock\.json$') { continue }
        $f = New-Object IO.FileInfo $p
        $relative=$p.Substring($root.Length)
        $stamp="$($f.Length)/$($f.LastWriteTimeUtc.Ticks)"
        if (!(Test-CheckPath $name 'Scout') -or $f.Length -gt 524288) {
          # Metadata only. Changes here cannot be checked by the local workers.
          if ($unsupported.Count -lt 500) { $unsupported[$relative]=$stamp } else { $limited=$true }
          if ($f.Length -gt 524288 -and (Test-CheckPath $name 'Scout')) { $limited=$true }
          continue
        }
        $files[$relative]=$stamp
      }
    } catch { $limited=$true }
    if ($seen -gt 3000 -or $files.Count -ge 500) { $limited=$true;break }
  }
  $commit = ''
  if (Test-Path -LiteralPath (Join-Path $root '.git')) {
    $git = Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($git) {
      $head = & $git.Source -C ($root.TrimEnd('\')) rev-parse --verify --quiet HEAD 2>$null
      if ($LASTEXITCODE -eq 0 -and $head -match '^[0-9a-f]{40,64}$') { $commit = $head }
    }
  }
  return @{files=$files;unsupported=$unsupported;limited=$limited;commit=$commit}
}

function Get-ChangePlan($before,$after) {
  $plan=@{roles=@();paths=@{Scout=@();Lint=@()};changed=@();removed=@();unsupported=@()
          limited=[bool]($before.limited -or $after.limited);fallback=$false;headChanged=$false}
  if ($null -eq $before.files -or $null -eq $after.files) {
    $plan.fallback=$true
    $plan.roles=@('Scout','Lint')
    return $plan
  }
  $plan.headChanged=[string]$before.commit -ne [string]$after.commit
  $previous=$before.files.Clone()
  $current=$after.files.Clone()
  if ($before.unsupported) { $previous += $before.unsupported }
  if ($after.unsupported) { $current += $after.unsupported }
  $plan.removed=@($previous.Keys | Where-Object { !$current.ContainsKey($_) } | Sort-Object)
  $plan.changed=@($current.Keys | Where-Object { $current[$_] -ne $previous[$_] } | Sort-Object)
  foreach ($file in $plan.changed) {
    if (!$after.files.ContainsKey($file) -or !(Test-CheckPath $file 'Scout')) {
      $plan.unsupported+=$file
      continue
    }
    $plan.paths.Scout+=$file
    if (Test-CheckPath $file 'Lint') { $plan.paths.Lint+=$file }
  }
  foreach ($roleName in 'Scout','Lint') {
    if ($plan.paths[$roleName].Count) { $plan.roles+=$roleName }
  }
  return $plan
}

function Compare-OfficeInventory($before,$after) {
  $changed = @()
  if ($before.commit -ne $after.commit) { $changed += 'HEAD' }
  foreach ($name in $before.files.Keys) {
    if ($before.files[$name] -ne $after.files[$name]) { $changed += $name }
  }
  foreach ($name in $after.files.Keys) {
    if (!$before.files.ContainsKey($name)) { $changed += $name }
  }
  return $changed
}

function Test-OfficeRelay {
  # Use an isolated hook mailbox. No real session or user config is touched.
  $probe=[guid]::NewGuid().ToString('N')
  $folder=Join-Path ([IO.Path]::GetTempPath()) "AgentOffice-probe-$probe"
  $hook=Join-Path $PSScriptRoot 'hook.ps1'
  $null=New-Item -ItemType Directory -Path $folder -ErrorAction Stop
  try {
    [IO.File]::WriteAllText("$folder\probe.msg",$probe)
    $event=@{hook_event_name='PostToolUse';transcript_path='probe.jsonl'} | ConvertTo-Json -Compress
    $reply=$event | & (Join-Path $PSHOME 'powershell.exe') -NoProfile -ExecutionPolicy Bypass -File $hook -Probe $probe
    if ($LASTEXITCODE -ne 0) { throw 'Hook process failed.' }
    $msg=($reply | ConvertFrom-Json -ErrorAction Stop).hookSpecificOutput.additionalContext
    if (!$msg -or !$msg.EndsWith($probe) -or (Test-Path -LiteralPath "$folder\probe.msg")) { throw 'Hook delivery failed.' }
    return @{checked=1;issues=0;summary='Hook round trip passed';report="The local PostToolUse hook consumed the one-time message and returned the matching additional context. This tests the Office script in isolation. Provider trust is confirmed only by a real session signal."}
  } finally {
    foreach ($n in 'probe.hooked','probe.msg','last-hook') { [IO.File]::Delete((Join-Path $folder $n)) }
    [IO.Directory]::Delete($folder)
  }
}

function Test-PlainPath($path) {
  # A directory can have been replaced by a junction since inventory collection.
  while ($path) {
    if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) { return $false }
    $path=[IO.Path]::GetDirectoryName($path)
  }
  return $true
}

function Read-CheckScope($manifest,$inventory,$name) {
  $path=[IO.Path]::GetFullPath($manifest)
  if (!(Test-PlainPath $path) -or (New-Object IO.FileInfo $path).Length -gt 524288) {
    throw 'Invalid check manifest.'
  }
  $json=[IO.File]::ReadAllText($path).Trim()
  if (!$json.StartsWith('[') -or !$json.EndsWith(']')) { throw 'Expected an array of relative paths.' }
  $entries=ConvertFrom-Json -InputObject ('{"paths":'+$json+'}') -ErrorAction Stop
  if ($entries.paths -isnot [array] -or $entries.paths.Count -gt 500) { throw 'Invalid check scope.' }
  $scope=@{files=@{};skipped=0}
  foreach ($file in $entries.paths) {
    # Only inventory keys drive file reads. Never combine a manifest entry with the root.
    if ($file -isnot [string] -or !$inventory.files.ContainsKey($file) -or !(Test-CheckPath $file $name)) {
      $scope.skipped++
      continue
    }
    $scope.files[$file]=$true
  }
  return $scope
}

function Invoke-SourceCheck($root,$name,$manifest=$null) {
  $inventory=Get-OfficeInventory $root
  $skipped=0
  $scope=$null
  if ($null -ne $manifest) {
    $scope=Read-CheckScope $manifest $inventory $name
    $skipped=$scope.skipped
    if ($skipped) { $inventory.limited=$true }
  }
  $notes=New-Object Collections.Generic.List[string]
  $checked=0
  $bytes=0
  $visited=New-Object Collections.Generic.List[string]
  foreach ($file in ($inventory.files.Keys | Sort-Object)) {
    if ($scope -and !$scope.files.ContainsKey($file)) { continue }
    if (!(Test-CheckPath $file $name)) { continue }
    $path=Join-Path $root $file
    try {
      $size=(New-Object IO.FileInfo $path).Length
      if (!(Test-PlainPath $path) -or $size -gt 524288) { $skipped++; $inventory.limited=$true; continue }
      $bytes+=$size
      if ($bytes -gt 16777216) { $inventory.limited=$true;break }
      $text=[IO.File]::ReadAllText($path)
      $checked++
      $visited.Add($file)
      if ($name -eq 'Scout') {
        $hits=[regex]::Matches($text,'(?m)^(?:<{7}|>{7})(?=[ \t]|\r?$)')
        foreach ($hit in $hits) {
          $line=($text.Substring(0,$hit.Index) -split "\n").Count
          $notes.Add("$file line $line - possible conflict marker")
          if ($notes.Count -ge 30) { break }
        }
      } elseif ($file -match '\.json$') {
        if (!$text.Trim()) { throw 'Empty JSON' }
        $null = ConvertFrom-Json -InputObject $text -ErrorAction Stop
      } else {
        $parseErrors=$null
        [void][Management.Automation.Language.Parser]::ParseInput($text,[ref]$null,[ref]$parseErrors)
        foreach ($e in $parseErrors) { if ($notes.Count -ge 30) { break }; $notes.Add("$file line $($e.Extent.StartLineNumber) - $($e.ErrorId)") }
      }
    } catch {
      if (!$visited.Contains($file)) { $skipped++; $inventory.limited=$true }
      $notes.Add("$file - could not read or parse")
    }
    if ($notes.Count -ge 30) { $inventory.limited=$true;break }
  }
  $title=if ($name -eq 'Scout') { 'Conflict markers' } else { 'PowerShell and JSON syntax' }
  $summary=if (!$checked -and !$notes.Count) { 'No matching files' } else { "$checked files checked, $($notes.Count) findings" }
  if ($skipped) { $summary+=", $skipped skipped" }
  $lines=@($title,$summary,'')+@($notes.ToArray())
  if ($inventory.reason) { $lines+=$inventory.reason }
  if ($inventory.limited) { $lines+='Partial scan. Some paths were unavailable, out of scope or exceeded the scan limits.' }
  $lines+=@('','Files inspected (first 20)')+@($visited.ToArray() | Select-Object -First 20)
  return @{limited=$inventory.limited;findings=@($notes.ToArray());checked=$checked;skipped=$skipped;issues=$notes.Count;summary=$summary;report=($lines -join [Environment]::NewLine)}
}

if ($MyInvocation.InvocationName -ne '.' -and $Role) {
  $ErrorActionPreference='Stop'
  [Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
  $result=if ($Role -eq 'Relay') { Test-OfficeRelay }
          elseif ($PSBoundParameters.ContainsKey('PathsFile')) { Invoke-SourceCheck $PWD.Path $Role $PathsFile }
          else { Invoke-SourceCheck $PWD.Path $Role }
  ConvertTo-Json $result -Depth 4 -Compress
}
