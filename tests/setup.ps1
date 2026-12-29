# Windows PowerShell 5.1. A new user's path from an empty profile, without editing any settings by hand.
# Everything lives in a disposable folder. No provider starts and no real settings are read or written.
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$box=Join-Path ([IO.Path]::GetTempPath()) "Crewfloor setup $([guid]::NewGuid().ToString('N'))"
$plain=New-Object Text.UTF8Encoding($false)
$savedEnv=@{}
foreach ($name in 'CLAUDE_CONFIG_DIR','CODEX_HOME','USERPROFILE','APPDATA','LOCALAPPDATA','ProgramFiles','Path') { $savedEnv[$name]=[Environment]::GetEnvironmentVariable($name) }
function Check($ok,$label) { if (!$ok) { throw "FAIL $label" }; Write-Host "PASS $label" }
try {
  $app=Join-Path $box 'local\AgentOffice'
  $null=New-Item $app,"$box\roaming","$box\programs" -ItemType Directory
  $env:CLAUDE_CONFIG_DIR="$box\.claude"; $env:CODEX_HOME="$box\.codex"
  $env:USERPROFILE=$box; $env:APPDATA="$box\roaming"; $env:LOCALAPPDATA="$box\local"; $env:ProgramFiles="$box\programs"
  # An installed copy, because hooks may only be set up from there.
  foreach ($pattern in '*.ps1','*.cjs','*.html') { Copy-Item "$root\$pattern" $app }
  Copy-Item -LiteralPath "$root\ui" -Destination $app -Recurse
  $code=[IO.File]::ReadAllText("$app\office.ps1")
  $code=$code.Substring(0,$code.IndexOf('$listener = New-Object'))
  $code=$code.Replace('Join-Path $HOME ','Join-Path $box ').Replace('Join-Path $PSScriptRoot ','Join-Path $app ').Replace('Split-Path -Parent $page','$app')
  . ([scriptblock]::Create($code))
  $ErrorActionPreference='Stop'
  if ($state -ne "$box\.agent-office" -or $officeRoot -ne $app -or $installedRoot -ne $app -or $claude -ne "$box\.claude") { throw 'Fixture not isolated' }
  $realNode=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
  $savedDirs=@()
  function Get-SavedPath { $savedDirs }
  function Send($action,$more=@{}) { return (ConvertTo-Json (Act (ConvertTo-Json (@{action=$action}+$more) | ConvertFrom-Json)) -Depth 6 -Compress | ConvertFrom-Json) }
  function Get-Files { @(Get-ChildItem $box -Recurse -File -Force | Where-Object { $_.FullName -notlike "$app\*" } | ForEach-Object { "$($_.FullName) $($_.Length)" }) -join "`n" }

  Write-Host '== Empty profile without Node'
  $env:Path=Join-Path $env:SystemRoot 'System32'
  $before=Get-Files
  $s=Send 'setup'
  Check (!$s.opencode) 'OpenCode is not claimed without its folders'
  Check ($s.ok -and $s.installed -and $s.node.state -eq 'missing' -and !$s.project) 'Missing Node is reported before anyone presses Connect'
  foreach ($p in 'claude','codex') { Check (!$s.$p.folder -and !$s.$p.ran -and $s.$p.hooks -eq 'missing' -and !$s.$p.signal -and $s.$p.launch -eq 'unavailable') "$p is reported as absent" }
  Check ((Get-Files) -eq $before) 'Checking writes nothing'
  $r=Send 'repairHooks'
  Check (!$r.ok -and $r.message -match 'Open Claude Code or Codex once') 'Hook setup without a provider says what to do'

  Write-Host '== Node installed later'
  $stand=Join-Path $box 'node here'
  $null=[IO.Directory]::CreateDirectory($stand)
  Copy-Item -LiteralPath $realNode "$stand\node.exe"
  $savedDirs=@("`"$stand`"")
  $n=(Send 'setup').node
  Check ($n.state -eq 'ready' -and $n.path -eq "$stand\node.exe" -and $n.clients -eq 'ready') 'Node on the saved PATH is found without restarting Crewfloor, and named'
  $null=New-Item "$box\programs\nodejs" -ItemType Directory
  Move-Item "$stand\node.exe" "$box\programs\nodejs\node.exe"
  $n=(Send 'setup').node
  Check ($n.state -eq 'ready' -and $n.path -eq "$box\programs\nodejs\node.exe" -and $n.clients -eq 'missing') 'A removed copy is forgotten at once, and apps that cannot find Node are reported'
  # Older versions, one of them with SQLite. Only their output matters.
  foreach ($v in @(@{name='v18';text='18.20.0';code=1},@{name='v22';text='22.13.0';code=0})) {
    $null=New-Item "$box\$($v.name)" -ItemType Directory
    Add-Type -OutputType ConsoleApplication -OutputAssembly "$box\$($v.name)\node.exe" -TypeDefinition "public class F$($v.name) { public static int Main() { System.Console.Write(`"$($v.text)`"); return $($v.code); } }"
    $env:Path="$box\$($v.name);$env:SystemRoot\System32"
    $savedDirs=@("$box\$($v.name)","$box\programs\nodejs")
    $n=(Send 'setup').node
    Check ($n.state -eq 'ready' -and $n.path -eq "$box\programs\nodejs\node.exe" -and $n.clients -eq 'old') "$($v.name) first on PATH does not hide a newer Node, and the apps are warned"
    Check ((Find-Node) -eq $n.path) "Workers use the same Node that was checked, not $($v.name)"
    Rename-Item "$box\programs\nodejs\node.exe" 'gone.exe'
    $n=(Send 'setup').node
    Check ($n.state -eq 'old' -and $n.version -eq $v.text -and !(Find-Node)) "$($v.name) alone is reported as too old and never used"
    Rename-Item "$box\programs\nodejs\gone.exe" 'node.exe'
  }
  $env:Path="$env:SystemRoot\System32"
  $savedDirs=@("$box\programs\nodejs")
  Check ((Send 'setup').node.clients -eq 'ready') 'Apps opened now would find the right Node'

  Write-Host '== Add folder before any agent has run'
  $project=Join-Path $box 'work\my app'
  $null=[IO.Directory]::CreateDirectory($project)
  foreach ($bad in '','relative','C:\','\\server\share',$box,$env:SystemRoot,"$box\missing","$box\work\a|b","$app\office.ps1") { Check (!(Send 'addFolder' @{cwd=$bad}).ok) "Refuses '$($bad.Replace($box,'<profile>'))'" }
  Check (!(Act @{action='addFolder';cwd=@($project)}).ok -and !(Act @{action='addFolder'}).ok) 'Refuses a malformed path'
  Check (@($meta.projects).Count -eq 0) 'A refused folder is not kept'
  $r=Send 'addFolder' @{cwd=$app}
  Check (!$r.ok -and $r.message -match 'Crewfloor runs from' -and @($meta.projects).Count -eq 0) "Refuses Crewfloor's own folder"
  $r=Send 'addFolder' @{cwd="`"$($project.Replace('\','/'))/`""}
  Check ($r.ok -and $r.cwd -eq $project) 'A path copied from File Explorer works, with quotes and slashes'
  $r=Send 'addFolder' @{cwd=$project.ToUpper()}
  Check ($r.ok -and $r.cwd -eq $project -and @($meta.projects).Count -eq 1) 'Adding it twice changes nothing'
  Check (@((Load-Meta).projects | Where-Object { $_.source -eq 'user' }).Count -eq 1) 'The folder is remembered after a restart'
  for ($i=0;$i -lt 40;$i++) { Remember-Project 'codex' "C:\fixture\$i" }
  Check ((Test-AddedFolder $project) -and @($meta.projects).Count -eq 31) 'Newer sessions never push out an added folder'
  $s=Send 'setup' @{cwd=$project}
  Check ($s.project.added -and !$s.project.bridge.enabled -and !$s.project.bridge.configured.claude -and !$s.project.entry -and !$s.linked) 'The new project starts disconnected'
  Check (!(Send 'setup' @{cwd="$box\elsewhere"}).ok) 'Setup refuses an unknown folder'

  Write-Host '== Providers opened after installation'
  foreach ($p in 'claude','codex') {
    $other=if ($p -eq 'claude') { 'codex' } else { 'claude' }
    $dir=Join-Path $box ".$p"
    $file=if ($p -eq 'claude') { "$dir\settings.json" } else { "$dir\hooks.json" }
    $null=[IO.Directory]::CreateDirectory($dir)
    [IO.File]::WriteAllText($file,'{"keep":1}',$plain)
    $s=Send 'setup'
    Check ($s.$p.folder -and !$s.$p.ran -and $s.$p.hooks -eq 'missing' -and [IO.File]::ReadAllText($file) -eq '{"keep":1}') "A $p settings folder is detected without claiming a session, and nothing is written"
    $r=Send 'repairHooks'
    if ($p -eq 'claude') { Check (!$r.ok -and $r.message -match 'once, then try again' -and [IO.File]::ReadAllText($file) -eq '{"keep":1}') 'A settings folder alone gets no hooks' }
    else {
      Check ($r.ok -and $r.message -notmatch 'Codex') 'A leftover Codex folder is not reported to a Claude Code user'
      [IO.File]::WriteAllText($file,'{broken',$plain)
      $r=Send 'repairHooks'
      Check ($r.ok -and $r.message -notmatch 'Codex') 'A broken leftover Codex file is not an error for a Claude Code user'
      [IO.File]::WriteAllText($file,'{"keep":1}',$plain)
      [IO.File]::Delete("$file.before-agent-office")
    }
    $null=New-Item "$dir\$(if ($p -eq 'codex') { 'sessions' } else { 'projects' })\fixture" -ItemType Directory
    Check ((Send 'setup').$p.ran) "A $p session folder is evidence that it ran"
    $r=Send 'repairHooks'
    $s=Send 'setup'
    Check (($r.message -match 'Codex asks') -eq ($p -eq 'codex')) "Hook setup mentions the Codex review only when Codex is there, after $p"
    Check ($r.ok -and $s.$p.hooks -eq 'ready' -and !$s.$p.signal) "One action sets up $p hooks, and no signal is claimed"
    Check (([IO.File]::ReadAllText($file) | ConvertFrom-Json).keep -eq 1 -and [IO.File]::Exists("$file.before-agent-office")) "$p settings are kept, with a backup"
    $marker=if ($p -eq 'codex') { 'rollout-fixture' } else { [guid]::NewGuid().ToString() }
    [IO.File]::WriteAllText("$state\$marker.hooked",'2.2')
    $s=Send 'setup'
    Check ($s.$p.signal -and ($p -eq 'codex' -or !$s.$other.signal)) "A $p signal counts for $p"
    $good=[IO.File]::ReadAllText($file)
    [IO.File]::SetLastWriteTimeUtc("$state\$marker.hooked",[DateTime]::UtcNow.AddHours(-1))
    Check (!(Send 'setup').$p.signal) "A $p signal from before the last settings change does not count"
    [IO.File]::SetLastWriteTimeUtc("$state\$marker.hooked",[DateTime]::UtcNow.AddSeconds(1))
    Check ((Send 'setup').$p.signal) "A newer $p signal counts again"
    [IO.File]::WriteAllText($file,'{broken',$plain)
    Check ((Send 'setup').$p.hooks -eq 'unreadable') "Unreadable $p settings are reported"
    $r=Send 'repairHooks'
    Check ([IO.File]::ReadAllText($file) -eq '{broken' -and !$r.ok -and $r.message -match 'could not be read') "Unreadable $p settings are left alone and reported"
    [IO.File]::WriteAllText($file,$good,$plain)
  }
  # The other provider is healthy here, which must not hide the problem.
  $file="$box\.codex\hooks.json"; $good=[IO.File]::ReadAllText($file)
  [IO.File]::WriteAllText($file,'{broken',$plain)
  $r=Send 'repairHooks'
  Check (!$r.ok -and $r.message -match 'set up for Claude Code' -and $r.message -match 'Codex settings could not be read') 'A partial repair names both results'
  [IO.File]::WriteAllText($file,$good,$plain)
  foreach ($event in 'Interrupt','PostToolUseFailure') {
    $file="$box\.claude\settings.json"; $cfg=[IO.File]::ReadAllText($file) | ConvertFrom-Json
    $cfg.hooks.PSObject.Properties.Remove($event)
    [IO.File]::WriteAllText($file,(ConvertTo-Json $cfg -Depth 30),$plain)
    $script:nextCheck=[DateTime]::MinValue
    Check ((Send 'setup').claude.hooks -eq 'partial' -and (Get-OfficeIntegration).claude -match "$event missing") "A missing Claude $event hook is reported"
    Check ((Send 'repairHooks').ok -and (Send 'setup').claude.hooks -eq 'ready') "Repair restores the $event hook"
  }
  $officeRoot=$root
  Check (!(Send 'repairHooks').ok) 'Hooks are never pointed at a download folder'
  $officeRoot=$app

  Write-Host '== Connect and remove'
  Check (Send 'bridge' @{op='connect';cwd=$project}).ok 'Connect works before any session has run'
  $s=Send 'setup' @{cwd=$project}
  Check ($s.project.bridge.enabled -and $s.project.bridge.configured.claude -and $s.project.bridge.configured.codex -and !$s.project.bridge.seen.codex -and !$s.project.bridge.seen.claude) 'Connected, with no contact claimed'
  Check ((Send 'setup').linked -and !$s.linked) 'With no project chosen, a connection somewhere is reported'
  $realWorker=${function:Invoke-NodeWorker}
  function Invoke-NodeWorker { @{ok=$false;message='Fixture failure.'} }
  $s=Send 'setup' @{cwd=$project}
  ${function:Invoke-NodeWorker}=$realWorker
  Check ($s.ok -and !$s.project.bridge -and $s.project.problem -eq 'Fixture failure.' -and $s.project.entry) 'A failed connection check is reported, not guessed'
  $goodState=${function:Get-NodeState}
  function Get-NodeState { @{state='missing';version='';path=''} }
  $mcp="$project\.mcp.json"; $toml="$project\.codex\config.toml"
  $s=Send 'setup' @{cwd=$project}
  Check ($s.ok -and !$s.project.bridge -and $s.project.entry) 'Without Node, a connected project still shows that the user chose to connect'
  Move-Item $mcp "$mcp.away"
  Check ((Send 'setup' @{cwd=$project}).project.entry) 'The Codex entry alone is enough to show it'
  Move-Item $toml "$toml.away"; Move-Item "$mcp.away" $mcp
  Check ((Send 'setup' @{cwd=$project}).project.entry) 'The Claude Code entry alone is enough to show it'
  $kept=[IO.File]::ReadAllText($mcp)
  [IO.File]::WriteAllText($mcp,'{"mcpServers":{"other":{}}}',$plain)
  [IO.File]::WriteAllText($toml,"# [mcp_servers.crewfloor]`n[mcp_servers.other]",$plain)
  Check (!(Send 'setup' @{cwd=$project}).project.entry) 'Other servers and a commented line are not mistaken for a connection'
  [IO.File]::WriteAllText($mcp,$kept,$plain); Remove-Item $toml; Move-Item "$toml.away" $toml
  ${function:Get-NodeState}=$goodState
  Write-Host '== A third agent'
  $loader="$project\.opencode\plugins\crewfloor.js"
  Check (!(Send 'bridge' @{op='connect';cwd=$project;agents=@('opencode')}).ok -and ![IO.File]::Exists($loader)) 'One agent alone is refused'
  $r=Send 'bridge' @{op='connect';cwd=$project;agents=@('codex','claude','opencode')}
  Check ($r.ok -and @($r.changed).Count -eq 1 -and [IO.File]::Exists($loader)) 'OpenCode is added without touching the other files'
  $s=Send 'setup' @{cwd=$project}
  Check ((@($s.project.bridge.crew) -join ',') -eq 'codex,claude,opencode' -and $s.project.bridge.configured.opencode) 'Setup sees all three'
  Check ((Send 'bridge' @{op='list';cwd=$project}).crew.Count -eq 3 -and (Send 'bridge' @{op='setup';cwd=$project}).opencode -match 'crewfloor\(') 'So does the Bridge panel'
  $r=Send 'bridge' @{op='start';cwd=$project;lead='codex';worker='all';brief=''}
  $list=Send 'bridge' @{op='list';cwd=$project}
  Check ($r.ok -and $r.lead -eq 'codex' -and ($r.helpers -join ',') -eq 'claude,opencode' -and $list.lead -eq 'codex' -and !@($list.tasks).Count) "A lead can be chosen without a task $($r.message)"
  $r=Send 'bridge' @{op='start';cwd=$project;lead='claude';worker='opencode';brief='Fixture'}
  Check ($r.ok -and $r.worker -eq 'opencode' -and !$r.heard) "A task can be started for it $($r.message)"
  $task=@((Send 'bridge' @{op='list';cwd=$project}).tasks)[0]
  Check (!(Send 'bridge' @{op='connect';cwd=$project;agents=@('codex','claude')}).ok) 'It cannot leave with an open task'
  Check ((Send 'bridge' @{op='cancel';cwd=$project;task=$task.id;revision=$task.revision}).ok -and (Send 'bridge' @{op='connect';cwd=$project;agents=@('claude','opencode')}).ok -and ![IO.File]::Exists($toml)) 'Codex can leave'
  $r=Send 'removeFolder' @{cwd=$project}
  Check (!$r.ok -and $r.message -match 'Disconnect') 'A connected folder must be disconnected first'
  $null=Send 'bridge' @{op='disconnect';cwd=$project}
  [IO.File]::WriteAllText("$project\mine.txt",'x')
  Check (![IO.File]::Exists($loader) -and [IO.File]::Exists("$project\mine.txt")) 'Disconnecting removes the OpenCode file'
  Check (!(Send 'setup').linked) 'After disconnecting, none is reported'
  Check ((Send 'removeFolder' @{cwd=$project}).ok -and !(Test-AddedFolder $project) -and [IO.File]::Exists("$project\mine.txt")) 'Removing a folder leaves its files alone'
  Check (!(Send 'removeFolder' @{cwd='C:\fixture\39'}).ok) 'A project seen from a session cannot be removed this way'
  Write-Host 'Passed setup from an empty profile, late Node and providers, folder rules, hook repair and connection checks.'
} finally {
  foreach ($name in $savedEnv.Keys) { [Environment]::SetEnvironmentVariable($name,$savedEnv[$name]) }
  if ((Split-Path $box -Leaf) -match '^Crewfloor setup [a-f0-9]{32}$' -and (Test-Path -LiteralPath $box) -and (Resolve-Path -LiteralPath $box).Path -eq $box) {
    Remove-Item -LiteralPath $box -Recurse -Force -ErrorAction Continue # Never hides why the suite stopped.
  }
}
