# Keep provider turn state, transcript activity and hook availability independent.
$desktopRows=@{}
$desktopMode='Transcript only'
$nextDesktopCheck=[DateTime]::MinValue
$sessionTitles=@{}
$titleRevision=''
$resolvedNames=@{}

function Update-DesktopStatus {
  if ([DateTime]::UtcNow -lt $script:nextDesktopCheck) { return }
  $script:nextDesktopCheck=[DateTime]::UtcNow.AddSeconds(3)
  $script:desktopRows=@{}
  $script:desktopMode='Transcript only'
  $index=Join-Path $codex 'session_index.jsonl'
  if (Test-Path -LiteralPath $index) {
    $revision=[IO.File]::GetLastWriteTimeUtc($index).Ticks
    if ($revision -ne $script:titleRevision) {
      $script:titleRevision=$revision
      $script:sessionTitles=@{}
      foreach ($line in ((Chunk $index 131072 $true) -split "\n")) {
        try {
          $title=$line | ConvertFrom-Json -ErrorAction Stop
          if ($title.id -and $title.thread_name) { $script:sessionTitles[$title.id]=Short $title.thread_name 128 }
        } catch {}
      }
    }
  }
  if (!(Test-Path -LiteralPath (Join-Path $codex 'thread_history_1.sqlite'))) { return }
  $script:desktopMode='Transcript fallback'
  try {
    $node=Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1
    $payload=& $node.Source --no-warnings (Join-Path $officeRoot 'codex-status.cjs') $codex 2>$null
    if ($LASTEXITCODE -ne 0 -or !$payload) { return }
    $data=$payload | ConvertFrom-Json -ErrorAction Stop
    foreach ($row in $data.rows) { $script:desktopRows[$row.file]=$row }
    $script:desktopMode='Desktop turn history'
  } catch {}
}

function Set-TurnStatus($a,$live,$mtime) {
  $a.signal='Transcript'
  if (!$live) { return }
  if ($live.providerName) { $a.providerName=Short $live.providerName 128 }
  if ($live.role) { $a.providerRole=Short $live.role 50 }
  if ($live.at+1200 -lt ([DateTimeOffset]$mtime).ToUnixTimeMilliseconds()) { return }
  $a.signal='Codex desktop'
  $a.revision="$($live.id)/$($live.at)/$($live.status)"
  $a.pending=$false
  if ($live.started -gt ([DateTimeOffset]$mtime).ToUnixTimeMilliseconds()+1000) {
    # Never present the previous turn's task or tool errors as current.
    $a.task=''; $a.errors=0; $a.lastError=''; $a.edits=@(); $a.files=@(); $a.log=@()
  }
  if ($a.cwd -and $live.edits) {
    $paths=@()
    foreach ($entry in @($live.edits)+@($a.edits)) {
      if (!$entry -or $paths.Count -ge 32) { continue }
      try {
        $full=[IO.Path]::GetFullPath([IO.Path]::Combine($a.cwd,"$entry"))
        if ($paths -notcontains $full) { $paths+=$full }
      } catch {}
    }
    $a.edits=$paths
  }
  switch ($live.status) {
    'completed' { $a.kind='done'; $a.now='Finished the turn' }
    'interrupted' { $a.kind='done'; $a.now='Turn aborted' }
    'failed' { $a.kind='done'; $a.now='Turn failed'; $a.errors=1; $a.lastError='Check Codex for the error' }
    'inProgress' {
      $a.kind='think'; $a.now='Turn in progress'
      if (!$live.finishedItem) {
        switch ($live.item) {
          'commandExecution' { $a.kind='run'; $a.now='Running a command' }
          'fileChange' { $a.kind='type'; $a.now='Editing files' }
          'webSearch' { $a.kind='web'; $a.now='Searching' }
          'collabAgentToolCall' { $a.kind='delegate'; $a.now='Coordinating agents' }
          'agentMessage' { $a.kind='type'; $a.now='Writing a response' }
          'mcpToolCall' { $a.kind='run'; $a.now='Using a tool' }
        }
      }
    }
    default { $a.kind='quiet'; $a.now='Turn state unavailable' }
  }
}

function Set-OfficeName($a) {
  $base=$a.sessionKey
  if ($meta.names.ContainsKey($base)) { $a.customName=$meta.names[$base] }
  elseif ($a.providerName) { $a.customName=$a.providerName }
  else {
    $suffix=$base.Substring([Math]::Max(0,$base.Length-6))
    $prefix=if ($a.providerRole) { $a.providerRole } elseif ($a.source -eq 'codex') { 'Codex' } else { 'Claude' }
    $a.customName="$prefix $suffix"
  }
  $script:resolvedNames[$base]=$a.customName
}
function Get-OfficeName($base) {
  if ($meta.names.ContainsKey($base)) { return $meta.names[$base] }
  if ($script:resolvedNames[$base]) { return $script:resolvedNames[$base] }
  return $base.Substring([Math]::Max(0,$base.Length-8))
}
