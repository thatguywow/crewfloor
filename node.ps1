# Finds one Node.js that Crewfloor can use, and proves it by running it once. Shared by the server and the installer.
$nodeChecked=@{}

# The current process cannot see later PATH updates.
function Get-SavedPath {
  foreach ($scope in 'Machine','User') { "$([Environment]::GetEnvironmentVariable('Path',$scope))" -split ';' }
}

function Get-NodeIn($folders) {
  foreach ($dir in $folders) {
    $dir="$dir".Trim().Trim('"')
    if ($dir -notmatch '^[A-Za-z]:[\\/]' -or $dir -match '["%]') { continue }
    try { $file=[IO.Path]::GetFullPath([IO.Path]::Combine($dir,'node.exe')) } catch { continue }
    if ([IO.File]::Exists($file)) { $file }
  }
}

# Version 24 or later with built-in SQLite. A result is kept only while the same file is still there.
function Test-Node($file) {
  try { $info=[IO.FileInfo]::new($file); if (!$info.Exists) { return @{state='missing';version='';path=''} }; $stamp="$($info.Length) $($info.LastWriteTimeUtc.Ticks)" }
  catch { return @{state='unknown';version='';path=$file} }
  $known=$nodeChecked[$file]
  if ($known -and $known.stamp -eq $stamp) { return $known.value }
  $proc=[Diagnostics.Process]::new()
  try {
    $start=$proc.StartInfo
    $start.FileName=$file
    $start.Arguments='-e "process.stdout.write(process.versions.node);require(''node:sqlite'')"'
    $start.UseShellExecute=$false
    $start.CreateNoWindow=$true
    $start.RedirectStandardOutput=$start.RedirectStandardError=$true
    [void]$proc.Start()
    $text=$proc.StandardOutput.ReadToEndAsync()
    $null=$proc.StandardError.ReadToEndAsync()
    if (!$proc.WaitForExit(3000)) { try { $proc.Kill() } catch {}; return @{state='unknown';version='';path=$file} }
    $version="$($text.Result)" -replace '[^0-9.]',''
    $ready=$proc.ExitCode -eq 0 -and $version -match '^(\d+)\.' -and [int]$matches[1] -ge 24
    $value=@{state=$(if ($ready) { 'ready' } else { 'old' });version=$version;path=$file}
    $nodeChecked[$file]=@{stamp=$stamp;value=$value}
    return $value
  } catch { return @{state='unknown';version='';path=$file} } finally { $proc.Dispose() }
}

# An old copy on the inherited PATH must not hide a newer one. The standard folder comes before saved PATH entries.
function Get-NodeState {
  $first=$null
  $files=@(Get-NodeIn ("$env:Path" -split ';'))+@(Get-NodeIn @("$env:ProgramFiles\nodejs"))+@(Get-NodeIn (Get-SavedPath))
  foreach ($file in $files | Select-Object -Unique) {
    $value=Test-Node $file
    if ($value.state -eq 'ready') { return $value }
    if (!$first -or ($first.state -ne 'old' -and $value.state -eq 'old')) { $first=$value }
  }
  if ($first) { return $first }
  return @{state='missing';version='';path=''}
}

# Codex and Claude Code start the bridge with whatever node a newly opened app finds first.
function Get-ClientNodeState {
  $file=@(Get-NodeIn (Get-SavedPath)) | Select-Object -First 1
  if (!$file) { return 'missing' }
  return (Test-Node $file).state
}

function Find-Node {
  $value=Get-NodeState
  if ($value.state -eq 'ready') { return $value.path }
}
