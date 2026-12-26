# Called only by the authenticated command handler. No memory is included in /state.
function Invoke-ProjectMemory($q) {
  $cwd=$q.cwd
  if ($cwd -isnot [string] -or @(Get-LocalFolders) -notcontains $cwd) {
    return @{ok=$false;message='Pick a known local project.'}
  }
  $node=Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (!$node) { return @{ok=$false;message='Project memory requires Node 24 with SQLite support.'} }
  $proc=[Diagnostics.Process]::new()
  try {
    $ErrorActionPreference='Stop'
    $start=$proc.StartInfo
    $start.FileName=$node.Source
    $start.WorkingDirectory=$officeRoot
    $start.Arguments='--no-warnings "'+(Join-Path $officeRoot 'memory.cjs')+'" --office'
    $start.UseShellExecute=$false
    $start.CreateNoWindow=$true
    $start.RedirectStandardInput=$start.RedirectStandardOutput=$start.RedirectStandardError=$true
    $start.StandardOutputEncoding=[Text.Encoding]::UTF8
    # The server chooses storage. Note contents stay off command lines and disk outside SQLite.
    $payload=ConvertTo-Json -InputObject @{dir=$state;request=$q} -Depth 4 -Compress
    $bytes=[Text.Encoding]::UTF8.GetBytes($payload)
    [void]$proc.Start()
    $output=$proc.StandardOutput.ReadToEndAsync()
    $errors=$proc.StandardError.ReadToEndAsync()
    $proc.StandardInput.BaseStream.Write($bytes,0,$bytes.Length)
    $proc.StandardInput.Close()
    if (!$proc.WaitForExit(2500)) {
      try { $proc.Kill() } catch {}
      return @{ok=$false;message='Memory timed out. Refresh before retrying.'}
    }
    if ($proc.ExitCode -ne 0) { throw 'Worker failed' }
    $reply=$output.Result | ConvertFrom-Json -ErrorAction Stop
    if (!$reply.ok) { return @{ok=$false;message=$reply.message} }
    # Act returns hashtables for structured responses.
    switch ($q.op) {
      'list' { return @{ok=$true;notes=@($reply.notes)} }
      'read' { return @{ok=$true;note=$reply.note} }
      default { return @{ok=$true;id=$reply.id} }
    }
  } catch {
    return @{ok=$false;message='Memory could not be opened. Check Node 24 and local storage.'}
  } finally { $proc.Dispose() }
}
