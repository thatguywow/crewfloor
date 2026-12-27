# Run the actual HTTP loop under an isolated temporary home.
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$box=Join-Path ([IO.Path]::GetTempPath()) "OfficeHTTP-$([guid]::NewGuid().ToString('N'))"
[void](New-Item $box -ItemType Directory)
$testing=$null
$idle=$null
try {
  $fixture=Join-Path $box 'office.ps1'
  foreach ($pattern in '*.ps1','*.html','*.cjs') { Copy-Item "$root\$pattern" -Destination $box }
  Copy-Item -LiteralPath "$root\ui" -Destination $box -Recurse
  $script=[IO.File]::ReadAllText($fixture).Replace('Join-Path $HOME ','Join-Path $PSScriptRoot ')
  $script=$script.Replace('$env:CODEX_HOME','($null)').Replace('$env:CLAUDE_CONFIG_DIR','($null)')
  $script=$script.Replace('$agents = @(Get-Agents)','if (Test-Path "$PSScriptRoot\fault") { throw "fixture sensitive detail" }; $agents = @(Get-Agents)')
  # No provider or editor actions should be reachable in the test server.
  $script=$script.Replace('$res = Act $q','$res = if ($q.action -ceq "memory") { Invoke-ProjectMemory $q } else { @{ok=$false} }')
  $script=$script.Replace("Start-Process (`$url+'#connect='+`$code)",'[IO.File]::WriteAllText((Join-Path $PSScriptRoot "paired.txt"),$code)')
  [IO.File]::WriteAllText($fixture,$script)
  $l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
  $l.Start()
  $port=$l.LocalEndpoint.Port
  $l.Stop()
  $base="http://127.0.0.1:$port"
  $testing=Start-Process powershell.exe -WindowStyle Hidden -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File ""$fixture"" -NoBrowser -Port $port" -RedirectStandardError "$box\failure.txt"
  for ($i=0;$i -lt 24;$i++) {
    if ($testing.HasExited) {throw "Test server exited. $(Get-Content "$box\failure.txt" -Raw)"}
    try { if ((Invoke-RestMethod "$base/health" -TimeoutSec 2).ok) {break} } catch {}
    Start-Sleep -Milliseconds 150
  }
  $issues=0
  $html=(Invoke-WebRequest -UseBasicParsing "$base/").Content
  if ($html -match 'const TOKEN = ''[a-f0-9]{32}''') { $issues++;Write-Host 'FAIL secret returned in HTML' }
  . (Join-Path $box 'ui-assets.ps1')
  $refs = @([regex]::Matches($html,'(?:src|href)="(ui/[^"]+)"') | ForEach-Object { $_.Groups[1].Value })
  if (($refs -join ',') -cne ($officeAssets -join ',')) {throw 'UI asset manifest and page disagree'}
  foreach ($asset in $refs) {
    $reply=Invoke-WebRequest -UseBasicParsing "$base/$asset"
    $mime=if ($asset.EndsWith('.css')) { 'text/css' } else { 'text/javascript' }
    if ($reply.Headers['Content-Type'] -notlike "$mime*" -or $reply.Content -cne [IO.File]::ReadAllText((Join-Path $root $asset))) { throw "Bad asset: $asset" }
  }
  $code=200
  try { $null=Invoke-RestMethod "$base/ui/office.ps1" } catch { $code=[int]$_.Exception.Response.StatusCode }
  if ($code -ne 404) {throw 'Only manifest files should be served'}
  $code=200
  try { $null=Invoke-RestMethod "$base/unknown" } catch { $code=[int]$_.Exception.Response.StatusCode }
  if ($code -ne 404) { throw 'Unknown path should not return the control page' }
  $code=200
  try { $null=Invoke-RestMethod "$base/state" } catch { $code=[int]$_.Exception.Response.StatusCode }
  if ($code -ne 403) { throw 'Anonymous state access' }
  # A second launch should ask the original server to pair a tab.
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $fixture -Port $port
  # The original server creates this file, then writes to it. Wait for the full code.
  $pairCode=''
  for ($i=0;$i -lt 100 -and $pairCode -notmatch '^[0-9a-f]{32}$';$i++) {
    try { $pairCode=[IO.File]::ReadAllText("$box\paired.txt") } catch { }
    Start-Sleep -Milliseconds 50
  }
  if ($pairCode -notmatch '^[0-9a-f]{32}$') { throw 'The original server did not offer a pairing code' }
  $pair=@{'X-Office-Pair'=$pairCode}
  $ticket=Invoke-RestMethod "$base/connect" -Method Post -Headers $pair
  if (!$ticket.token -or $html.Contains($ticket.token)) { throw 'Pairing failed' }
  $code=200
  try { $null=Invoke-RestMethod "$base/connect" -Method Post -Headers $pair } catch { $code=[int]$_.Exception.Response.StatusCode }
  if ($code -ne 403) {throw 'Pairing should be one-time'}
  $headers=@{'X-Office-Token'=$ticket.token}
  $snapshot=Invoke-RestMethod "$base/state" -Headers $headers
  if (!$snapshot.version) {throw 'Authenticated state missing'}
  foreach ($provider in 'claude','codex') {
    $availability=$snapshot.cliStatus.$provider
    if ($availability -notin 'found','desktop','missing' -or $snapshot.clis.$provider -ne ($availability -eq 'found') -or $snapshot.readiness.$provider.status -ne $availability) {
      throw "Inconsistent CLI detection for $provider"
    }
  }
  $request=@{action='memory';op='save';cwd=$box;kind='Note';source='user';days=7;title='Local note';body='hidden checkpoint fixture'} | ConvertTo-Json -Compress
  $code=200
  try { $null=Invoke-RestMethod "$base/cmd" -Method Post -Body $request } catch { $code=[int]$_.Exception.Response.StatusCode }
  if ($code -ne 403 -or (Test-Path "$box\.agent-office\memory.sqlite")) { throw 'Anonymous memory access' }
  $put=Invoke-RestMethod "$base/cmd" -Method Post -Headers $headers -Body $request
  if (!$put.ok) { throw "Memory fixture save failed: $($put.message)" }
  $read=@{action='memory';op='read';cwd=$box;id=$put.id} | ConvertTo-Json -Compress
  $note=Invoke-RestMethod "$base/cmd" -Method Post -Headers $headers -Body $read
  if ($note.note.body -ne 'hidden checkpoint fixture') {throw 'Authenticated note read failed'}
  $pageState=(Invoke-WebRequest -UseBasicParsing "$base/state" -Headers $headers).Content
  if ($pageState.Contains('hidden checkpoint fixture') -or $pageState.Contains($put.id)) {throw 'Memory leaked into polling'}
  $idle=New-Object Net.Sockets.TcpClient('127.0.0.1',$port)
  Start-Sleep -Milliseconds 150
  $timing=[Diagnostics.Stopwatch]::StartNew()
  if (!(Invoke-RestMethod "$base/health" -TimeoutSec 10).ok) {throw 'Health unavailable'}
  $duration=$timing.ElapsedMilliseconds
  Write-Host "Health with idle client: $duration ms"
  if ($duration -gt 2000) { $issues++ }
  $idle.Close()
  $idle=New-Object Net.Sockets.TcpClient('127.0.0.1',$port)
  $fragment=[Text.Encoding]::ASCII.GetBytes("GET /health HTTP/1.1`r`nHost: 127.0.0.1:$port`r`n")
  $idle.GetStream().Write($fragment,0,$fragment.Length)
  if (!(Invoke-RestMethod "$base/health" -TimeoutSec 2).ok) { throw 'Partial headers stalled health' }
  $idle.GetStream().Write([byte[]](13,10),0,2)
  $idle.ReceiveTimeout=2000
  $reader=[IO.StreamReader]::new($idle.GetStream())
  if ($reader.ReadLine() -notmatch 'HTTP/1.1 200') { throw 'Fragmented request lost' }
  $reader.Dispose()
  $idle.Close()
  [IO.File]::WriteAllText("$box\fault",'')
  $code=200
  try { $null=Invoke-RestMethod "$base/state" -Headers $headers -TimeoutSec 5 } catch {
    $code=[int]$_.Exception.Response.StatusCode
    if ($_.ErrorDetails.Message -match 'fixture sensitive detail') { throw 'Response leaked private detail' }
  }
  Write-Host "Simulated service failure HTTP $code"
  if ($code -ne 500) { $issues++ }
  if ($issues) {throw "$issues transport checks failed"}
  Write-Host 'Passed anonymous access, authenticated state, idle connection and server error tests.'
} finally {
  if ($idle) { $idle.Close() }
  if ($testing) { if (!$testing.HasExited) { $testing.Kill(); $testing.WaitForExit() };$testing.Dispose() }
  if ((Split-Path $box -Leaf) -match '^OfficeHTTP-[a-f0-9]{32}$' -and (Resolve-Path -LiteralPath $box).Path -eq $box) { Remove-Item -LiteralPath $box -Recurse -Force }
}
