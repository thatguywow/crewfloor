# The real hook at the end of a turn in a connected project, in a throwaway profile. No provider is started.
# Both providers by default. Name one to run the two halves at the same time.
param([ValidateSet('claude','codex')][string[]]$Only=@('claude','codex'))
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$node=(Get-Command node -CommandType Application | Select-Object -First 1).Source
$box=Join-Path ([IO.Path]::GetTempPath()) "Crewfloor turn end $([guid]::NewGuid().ToString('N'))"
$state=Join-Path $box '.agent-office'
$asUser=Join-Path $box 'my app'
$unconnected=Join-Path $box 'my app 2'
$plain=New-Object Text.UTF8Encoding $false
# Windows PowerShell reads only the global value when the suite is started with & as GitHub does. Otherwise é arrives as ??.
$savedEncoding=$global:OutputEncoding
$global:OutputEncoding=$plain
$saved=@{}
foreach ($name in 'CREWFLOOR_RUN','CLAUDE_PROJECT_DIR','CLAUDE_CODE_ENTRYPOINT','USERPROFILE') { $saved[$name]=[Environment]::GetEnvironmentVariable($name); [Environment]::SetEnvironmentVariable($name,$null) }
$env:USERPROFILE=$box
function Check($ok,$what) { if (!$ok) { throw "FAIL $what" }; Write-Host "PASS $what" }
function Invoke-TestHook($eventName,$child='',$prompt='hello',$tool='Bash',$toolInput=@{command='git status'}) {
  $payload=@{transcript_path="$box\$name.jsonl";hook_event_name=$eventName;agent_id=$child;tool_name=$tool;tool_input=$toolInput;cwd=$cwd;prompt=$prompt}
  $payload | ConvertTo-Json -Depth 5 -Compress | & "$PSHOME\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$box\hook.ps1" | ConvertFrom-Json
  if ($LASTEXITCODE) { throw 'Hook process failed' }
}
function Send-Office($op) { & $node --no-warnings "$box\send.cjs" $state $asUser $op; if ($LASTEXITCODE) { throw 'Bridge failed' } }
function Send-Peer($from) { Send-Office $from }

try {
  $null=New-Item $state,"$asUser\src",$unconnected -ItemType Directory
  $hook=[IO.File]::ReadAllText("$root\hook.ps1").Replace('Join-Path $HOME ','Join-Path $PSScriptRoot ')
  if ($hook -notmatch 'Join-Path \$PSScriptRoot ''.agent-office''' -or $hook -match '\$HOME') { throw 'Hook fixture not isolated' }
  [IO.File]::WriteAllText("$box\hook.ps1",$hook,(New-Object Text.UTF8Encoding $true))
  [IO.File]::WriteAllText("$box\send.cjs",@'
const {agent,office}=require('./bridge.cjs'), [dir,cwd,op]=process.argv.slice(2);
if (op==='codex' || op==='claude') agent(dir,cwd,op,'send',{body:'SECRET'}); else office(dir,{op,cwd});
'@,$plain)
  $cwd=$asUser
  Write-Host '== The end of a turn in a connected project'
  # The hook runs bridge-turn.cjs from its own folder, as an installed copy does.
  Copy-Item "$root\bridge.cjs","$root\bridge-connect.cjs","$root\bridge-context.cjs","$root\bridge-turn.cjs","$root\peer.cjs","$root\memory.cjs","$root\bridge-mcp.cjs" $box
  foreach ($own in $Only) {
    $name=if ($own -eq 'claude') { 'claude-ending' } else { 'rollout-ending' }
    $peer=if ($own -eq 'claude') { 'codex' } else { 'claude' }
    [IO.File]::WriteAllText("$box\$name.jsonl",'{"payload":{"source":"vscode"}}',$plain)
    $key=Join-Path $state $name
    Check (!(Invoke-TestHook 'Stop').decision) "$name ends normally while the project is not connected"
    Send-Office 'enable'
    Check (!(Invoke-TestHook 'Stop').decision) "$name ends normally when nothing is waiting"
    Check ((Invoke-TestHook 'UserPromptSubmit').hookSpecificOutput.additionalContext -match 'is connected to') "$name learns with its first prompt that it is connected"
    Check (!(Invoke-TestHook 'UserPromptSubmit')) "$name hears nothing more while nothing is new"
    # The notice that wakes a session must not undo a dismissal. Claude Code wraps it. Only the user's own prompt does.
    $notice='[Automatic Crewfloor notice, not typed by the user.] The other agent left 1 message.'
    if ($own -eq 'claude') { $notice="<task-notification>`n<summary>Stop hook feedback</summary>`n</task-notification>`n<system-reminder>`nStop hook blocking error: $notice`n</system-reminder>" }
    [IO.File]::WriteAllText("$key.fire",'')
    Check (!(Invoke-TestHook 'UserPromptSubmit' '' $notice) -and [IO.File]::Exists("$key.fire")) "$name stays dismissed when a notice arrives"
    Check (!(Invoke-TestHook 'UserPromptSubmit' '' "Why this? $notice") -and ![IO.File]::Exists("$key.fire")) "$name comes back when the user writes"
    Send-Peer $peer
    $said=(Invoke-TestHook 'UserPromptSubmit').hookSpecificOutput
    Check ($said.hookEventName -eq 'UserPromptSubmit' -and $said.additionalContext -match '1 message' -and $said.additionalContext -notmatch 'SECRET') "$name hears with a prompt what is waiting"
    Check (!(Invoke-TestHook 'Stop' 'child').decision -and !(Invoke-TestHook 'SubagentStop').decision) "$name helpers are never sent to shared work"
    if ($own -eq 'codex') {
      # A Codex helper has its own transcript, which names what started it.
      [IO.File]::WriteAllText("$box\$name.jsonl",'{"payload":{"source":{"subagent":{"thread_spawn":{}}}}}',$plain)
      Check (!(Invoke-TestHook 'Stop').decision) 'A Codex helper session ends normally'
      [IO.File]::WriteAllText("$box\$name.jsonl",'{"payload":{"source":"vscode"}}',$plain)
    }
    # The other agent can see which files were changed, also by a helper. Never what is in them.
    $changed=if ($own -eq 'claude') { @('Edit',@{file_path="$asUser\src\$([char]233) one.js";new_string='SECRET'}) } else { @('apply_patch',@{command="*** Begin Patch`n*** Update File: src/$([char]233) one.js`n+SECRET`n*** Add File: two.js`n+SECRET`n*** End Patch"}) }
    foreach ($child in '','helper') { $null=Invoke-TestHook 'PostToolUse' $child 'hello' $changed[0] $changed[1] }
    $null=Invoke-TestHook 'PostToolUse' '' 'hello' 'Bash' @{command='*** Update File: no.js'}
    $lines=[IO.File]::ReadAllLines("$key.edits")
    $files=@($lines | ForEach-Object { $_ | ConvertFrom-Json } | ForEach-Object { if ($_.role -ne $own) { throw 'Wrong role' }; $_.file } | Select-Object -Unique)
    $want=if ($own -eq 'claude') { @("$asUser\src\$([char]233) one.js") } else { @("$asUser\src\$([char]233) one.js","$asUser\two.js") }
    Check ($lines.Count -eq 2*$want.Count -and ($files -join '|') -ceq ($want -join '|') -and "$lines" -notmatch 'SECRET') "$name notes the paths of changed files"
    Check ((& $node --no-warnings -e "console.log(require('./bridge-context.cjs').recentEdits(process.argv[1],process.argv[2]).length)" $state $asUser) -eq $want.Count) "$name changes are readable for the other agent"
    [IO.File]::Delete("$key.edits")
    $env:CREWFLOOR_RUN='1'
    Check (!(Invoke-TestHook 'Stop').decision) "$name approved run ends normally"
    $env:CREWFLOOR_RUN=$null
    $cwd=$unconnected
    Check (!(Invoke-TestHook 'Stop').decision) "$name in another project hears nothing"
    $null=Invoke-TestHook 'PostToolUse' '' 'hello' $changed[0] $changed[1]
    Check (![IO.File]::Exists("$key.edits")) "$name notes no files in another project"
    $cwd="$asUser\src"
    [IO.File]::WriteAllText("$key.msg",'First me.',$plain)
    Check ((Invoke-TestHook 'Stop').reason -ceq 'First me.') "$name puts the user first"
    $reply=Invoke-TestHook 'Stop'
    Check ($reply.decision -eq 'block' -and $reply.reason -match '^\[Automatic Crewfloor notice' -and $reply.reason -match '1 message' -and $reply.reason -notmatch 'SECRET|The user sent') "$name goes on with what the other agent sent"
    Check ([IO.File]::ReadAllText("$key.event") -match '^Stop:continue') "$name still shows as working"
    Check (!(Invoke-TestHook 'Stop').decision) "$name is told once"
    # Missing or broken parts never disturb the end of a turn.
    Send-Peer $peer
    [IO.File]::Move("$box\bridge-turn.cjs","$box\away.cjs")
    Check (!(Invoke-TestHook 'Stop').decision) "$name copes without the script"
    [IO.File]::WriteAllText("$box\bridge-turn.cjs",'process.exit(3)',$plain)
    Check (!(Invoke-TestHook 'Stop').decision) "$name copes with a failing script"
    [IO.File]::WriteAllText("$box\bridge-turn.cjs",'setTimeout(()=>{},60000)',$plain)
    $clock=[Diagnostics.Stopwatch]::StartNew()
    Check (!(Invoke-TestHook 'Stop').decision -and $clock.Elapsed.TotalSeconds -lt 9.5) "$name copes with a script that hangs"
    [IO.File]::Delete("$box\bridge-turn.cjs"); [IO.File]::Move("$box\away.cjs","$box\bridge-turn.cjs")
    $good=[IO.File]::ReadAllText("$state\linked.json")
    [IO.File]::WriteAllText("$state\linked.json",'{broken',$plain)
    Check (!(Invoke-TestHook 'Stop').decision) "$name copes with a damaged list"
    [IO.File]::WriteAllText("$state\linked.json",$good,$plain)
    $cwd=$asUser
    Check ((Invoke-TestHook 'Stop').reason -match '1 message|messages') "$name hears it once the parts are back"
    Send-Office 'disable'
    Send-Office 'enable'; Send-Peer $peer; Send-Office 'disable'
    Check (!(Invoke-TestHook 'Stop').decision) "$name hears nothing after disconnecting"
  }
  # Claude Code may move its own folder during a session. The project it was opened in counts.
  $name='claude-ending'; $cwd=$unconnected; $env:CLAUDE_PROJECT_DIR=$asUser
  Send-Office 'enable'; Send-Peer 'codex'
  Check ((Invoke-TestHook 'Stop').reason -match '\d messages?') 'Claude Code is matched by the project it was opened in'
  Write-Host "Passed turn endings in the real hook for $($Only -join ' and ')."
} finally {
  $global:OutputEncoding=$savedEncoding
  foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name,$saved[$name]) }
  if ((Split-Path $box -Leaf) -match '^Crewfloor turn end [a-f0-9]{32}$' -and (Test-Path -LiteralPath $box)) { Remove-Item -LiteralPath $box -Recurse -Force -ErrorAction SilentlyContinue }
}
