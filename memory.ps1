# Shared by project memory and the agent bridge. Script is a fixed name, never a request value.
# Milliseconds. Agents often keep a PC busy, and then only starting Node takes a second.
$workerLimit=10000 # Something the user opened or clicked.
$pollLimit=2500 # The dashboard's own checks. They hold up everything else and come again.
function Invoke-NodeWorker($script,$label,$q,$limit=$workerLimit) {
  $node=Find-Node
  if (!$node) { return @{ok=$false;message="$label requires Node 24 with SQLite support."} }
  $proc=[Diagnostics.Process]::new()
  try {
    $ErrorActionPreference='Stop'
    $start=$proc.StartInfo
    $start.FileName=$node
    $start.WorkingDirectory=$officeRoot
    $start.Arguments='--no-warnings "'+(Join-Path $officeRoot $script)+'" --office'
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
    if (!$proc.WaitForExit($limit)) {
      try { $proc.Kill() } catch {}
      return @{ok=$false;message="$label timed out. Check whether it worked before you try again."}
    }
    if ($proc.ExitCode -ne 0) { throw 'Worker failed' }
    return ($output.Result | ConvertFrom-Json -ErrorAction Stop)
  } catch {
    return @{ok=$false;message="$label could not be opened. Check Node 24 and local storage."}
  } finally { $proc.Dispose() }
}

# Called only by the authenticated command handler. No memory is included in /state.
function Invoke-ProjectMemory($q) {
  if ($q.cwd -isnot [string] -or @(Get-LocalFolders) -notcontains $q.cwd) {
    return @{ok=$false;message='Pick a known local project.'}
  }
  $reply=Invoke-NodeWorker 'memory.cjs' 'Project memory' $q
  if (!$reply.ok) { return @{ok=$false;message=$reply.message} }
  # Act returns hashtables for structured responses.
  switch ($q.op) {
    'list' { return @{ok=$true;notes=@($reply.notes)} }
    'read' { return @{ok=$true;note=$reply.note} }
    default { return @{ok=$true;id=$reply.id} }
  }
}
