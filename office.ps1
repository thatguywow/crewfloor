# Crewfloor v2: local mission control server for Claude Code and Codex agents.
# Listens on localhost only and sends nothing to any external server.
param(
  [int]$Port = $(if ($env:AGENT_OFFICE_PORT) { [int]$env:AGENT_OFFICE_PORT } else { 8787 }),
  [switch]$NoBrowser,
  [switch]$PrintLink,
  [switch]$Tray
)

$ErrorActionPreference = 'SilentlyContinue'
$version = '2.10.0'
$startedAt = [DateTime]::UtcNow
$url = "http://127.0.0.1:$Port/"
$page = Join-Path $PSScriptRoot 'index.html'
. (Join-Path $PSScriptRoot 'ui-assets.ps1')
$claude = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $HOME '.claude' }
$codex = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$state = Join-Path $HOME '.agent-office'
$metaPath = Join-Path $state 'meta.json'
$rulesPath = Join-Path $state 'rules.json'
$autoLogPath = Join-Path $state 'auto-approved.log'
$logPath = Join-Path $state 'server.log'
[void](New-Item $state -ItemType Directory -Force)
$utf8NoBom = New-Object Text.UTF8Encoding($false)
$token = [guid]::NewGuid().ToString('N')

$cache = @{}
$activity = New-Object System.Collections.Generic.List[object]

function Write-Log($msg) {
  try {
    $line = "$([DateTime]::UtcNow.ToString('s'))Z  $msg`r`n"
    [IO.File]::AppendAllText($logPath, $line, $utf8NoBom)
  } catch {}
}

function Add-Activity($kind, $agent, $summary, $project = '', $source = '') {
  $entry = @{
    ts = [DateTime]::UtcNow.ToString('o')
    kind = $kind
    agent = $agent
    summary = $summary
    project = $project
    source = $source
  }
  $activity.Insert(0, $entry)
  while ($activity.Count -gt 60) { $activity.RemoveAt($activity.Count - 1) }
}

function Load-Meta {
  $default = @{
    projects = @()
    names = @{}
    crew = @{}
    desks = @{}
    hidden = @{}
  }
  if (-not (Test-Path $metaPath)) { return $default }
  try {
    $raw = [IO.File]::ReadAllText($metaPath, [Text.Encoding]::UTF8) | ConvertFrom-Json -ErrorAction Stop
    $res = @{
      projects = @()
      names = @{}
      crew = @{}
      desks = @{}
      hidden = @{}
    }
    if ($raw.projects) {
      foreach ($p in $raw.projects) {
        if ($p.cwd -and $p.source) {
          $res.projects += @{ source = "$($p.source)"; cwd = "$($p.cwd)"; lastSeen = "$($p.lastSeen)" }
        }
      }
    }
    if ($raw.names) {
      foreach ($prop in $raw.names.PSObject.Properties) { $res.names[$prop.Name] = "$($prop.Value)" }
    }
    if ($raw.crew) {
      foreach ($prop in $raw.crew.PSObject.Properties) { $res.crew[$prop.Name] = "$($prop.Value)" }
    }
    if ($raw.desks) {
      foreach ($prop in $raw.desks.PSObject.Properties) { $res.desks[$prop.Name] = [int]$prop.Value }
    }
    if ($raw.hidden) {
      foreach ($prop in $raw.hidden.PSObject.Properties) { $res.hidden[$prop.Name] = "$($prop.Value)" }
    }
    return $res
  } catch {
    Write-Log "Load-Meta error: $($_.Exception.Message)"
    return $default
  }
}

$meta = Load-Meta

$ruleCommands = @('git status','git diff --stat','git log -1 --oneline')
function Load-Rules {
  if (-not (Test-Path -LiteralPath $rulesPath)) { return }
  try {
    $raw = [IO.File]::ReadAllText($rulesPath) | ConvertFrom-Json -ErrorAction Stop
    foreach ($r in @($raw)) {
      if ($r.cwd -and $ruleCommands -ccontains $r.command -and $r.enabled -is [bool]) { $r }
    }
  } catch { Write-Log "Rules unreadable: $($_.Exception.Message)" }
}
$rules = @(Load-Rules)

function Save-Rules($incoming) {
  $clean = @()
  foreach ($r in @($incoming)) {
    if ($ruleCommands -cnotcontains $r.command -or $r.enabled -isnot [bool] -or
        $r.cwd -isnot [string] -or $r.cwd -notmatch '^[A-Za-z]:[\\/]') {
      return 'Pick a trusted Windows project and an exact command.'
    }
    $clean += @{ cwd=$r.cwd; command=$r.command; enabled=$r.enabled }
  }
  try {
    if ((Test-Path -LiteralPath $rulesPath) -and -not (Test-Path -LiteralPath "$rulesPath.bak")) {
      [IO.File]::Copy($rulesPath,"$rulesPath.bak")
    }
    [IO.File]::WriteAllText($rulesPath, (ConvertTo-Json -InputObject $clean -Depth 4), $utf8NoBom)
    $script:rules = $clean
  } catch { return "Failed to save rules: $($_.Exception.Message)" }
}

function Ingest-AutoLog {
  if (-not (Test-Path $autoLogPath)) { return }
  try {
    $txt = [IO.File]::ReadAllText($autoLogPath, [Text.Encoding]::UTF8)
    Remove-Item $autoLogPath -Force
    foreach ($line in ($txt -split "`r?`n")) {
      if (-not $line.Trim()) { continue }
      $p = $line -split '\|', 4
      if ($p.Count -ge 4) {
        $lbl = Get-OfficeName $p[1]
        Add-Activity 'auto' $lbl "Auto-approved ($($p[2])): $(Short $p[3] 70)" '' ''
      }
    }
  } catch {}
}

function Save-Meta {
  try {
    $json = ConvertTo-Json $meta -Depth 6
    [IO.File]::WriteAllText($metaPath, $json, $utf8NoBom)
  } catch {
    Write-Log "Save-Meta error: $($_.Exception.Message)"
  }
}

function Remember-Project($source, $cwd) {
  if (-not $source -or -not $cwd) { return }
  $now = [DateTime]::UtcNow.ToString('o')
  $found = $false
  foreach ($p in $meta.projects) {
    if ($p.source -eq $source -and $p.cwd -eq $cwd) {
      $p.lastSeen = $now
      $found = $true
      break
    }
  }
  if (-not $found) {
    $meta.projects += @{ source = $source; cwd = $cwd; lastSeen = $now }
    # Keep at most 30 recent projects, plus every folder the user added
    $seen = @($meta.projects | Where-Object { $_.source -ne 'user' })
    if ($seen.Count -gt 30) {
      $seen = @($seen | Sort-Object { $_.lastSeen } -Descending | Select-Object -First 30)
      $meta.projects = @($meta.projects | Where-Object { $_.source -eq 'user' }) + $seen
    }
    Save-Meta
  }
}

function Test-DesktopCli($path) {
  # A desktop session may put the private binary on its inherited PATH.
  return $path -match '[\\/]Claude-Data[\\/].+[\\/]claude-code[\\/].+[\\/]claude\.exe$'
}

function Find-Cli($name) {
  $cmd = Get-Command $name -CommandType Application -All -ErrorAction SilentlyContinue |
    Where-Object { $name -ne 'claude' -or !(Test-DesktopCli $_.Source) } | Select-Object -First 1
  if ($cmd -and $cmd.Source) { return $cmd.Source }
  $candidates = @(
    (Join-Path $env:APPDATA "npm\$name.cmd"),
    (Join-Path $env:LOCALAPPDATA "Programs\$name\$name.exe"),
    (Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Links\$name.exe"),
    (Join-Path $HOME ".local\bin\$name.exe"),
    (Join-Path $HOME ".local\bin\$name.cmd"),
    (Join-Path $HOME ".cargo\bin\$name.exe"),
    (Join-Path $HOME ".npm-global\bin\$name.cmd"),
    (Join-Path $env:APPDATA "npm\$name.ps1")
  )
  foreach ($c in $candidates) {
    if ($c -and [IO.File]::Exists($c)) { return $c }
  }
  foreach ($dir in Get-SavedPath) {
    $dir = "$dir".Trim().Trim('"')
    if ($dir -notmatch '^[A-Za-z]:[\\/]' -or $dir -match '["%]') { continue }
    foreach ($ext in 'exe','cmd') {
      try { $c = [IO.Path]::GetFullPath([IO.Path]::Combine($dir,"$name.$ext")) } catch { continue }
      if ([IO.File]::Exists($c) -and !(Test-DesktopCli $c)) { return $c }
    }
  }
  return $null
}

$desktopOnly = 'Claude Desktop detected. Crewfloor could not find the standalone Claude Code CLI. Check PATH or install the CLI and sign in to launch from Crewfloor.'
function Get-CliStatus($name, $exe = (Find-Cli $name)) {
  if ($exe) { return 'found' }
  if ($name -eq 'claude' -and (Test-Path "$env:LOCALAPPDATA\Claude-Data\*\claude-code\*\*\claude.exe" -PathType Leaf)) { return 'desktop' }
  return 'missing'
}

# Where the CLI was found matters after a restart: an inherited PATH entry can disappear
# and a saved one may be newer than this process.
function Get-CliOrigin($exe) {
  if (!$exe) { return '' }
  $dir = [IO.Path]::GetDirectoryName($exe).TrimEnd('\')
  $saved = @(Get-SavedPath | ForEach-Object { "$_".Trim().Trim('"').TrimEnd('\') }) -contains $dir
  $current = @("$env:PATH" -split ';' | ForEach-Object { $_.Trim().Trim('"').TrimEnd('\') }) -contains $dir
  if ($current -and $saved) { return 'path' }
  if ($current) { return 'inherited' }
  if ($saved) { return 'saved' }
  return 'folder'
}

function Get-CliReadiness($name) {
  $exe = Find-Cli $name
  $status = Get-CliStatus $name $exe
  $seen = $signInSeen[$name]
  $signIn = if ($seen) { $seen.state } else { 'unknown' }
  $launch = if ($status -ne 'found') { 'unavailable' } elseif ($signIn -eq 'worked') { 'ready' } elseif ($signIn -eq 'rejected') { 'sign-in' } else { 'untested' }
  return @{ status=$status; origin=(Get-CliOrigin $exe); signIn=$signIn; checked=$(if ($seen) { $seen.at } else { '' }); launch=$launch }
}

function Chunk($path, $max, $fromEnd) {
  $fs = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
  try {
    $n = [int][Math]::Min($fs.Length, $max)
    if ($fromEnd) { [void]$fs.Seek(-$n, 'End') }
    $b = New-Object byte[] $n
    $r = $fs.Read($b, 0, $n)
    [Text.Encoding]::UTF8.GetString($b, 0, $r).TrimStart([char]0xFEFF)
  } finally {
    $fs.Dispose()
  }
}

function Short($s, $n = 140) {
  $t = ("$s" -replace '\s+', ' ').Trim()
  if ($t.Length -gt $n) { $t.Substring(0, $n) + '...' } else { $t }
}

function Kind($n) {
  if ($n -match 'AskUser|request_user|ExitPlan') { 'wait' }
  elseif ($n -match 'Edit|Write|patch|NotebookEdit') { 'type' }
  elseif ($n -match 'Bash|shell|exec|command') { 'run' }
  elseif ($n -match 'Web|browser|fetch') { 'web' }
  elseif ($n -match 'Read|Grep|Glob|view|search|find') { 'read' }
  elseif ($n -match '^(Task|Agent)$|spawn|subagent') { 'delegate' }
  else { 'type' }
}

function Detail($x) {
  if ($x -is [string]) { return Short $x }
  foreach ($k in 'file_path', 'command', 'cmd', 'pattern', 'query', 'url', 'description') {
    if ($x.$k) {
      $val = if ($x.$k -is [array]) { $x.$k -join ' ' } else { "$($x.$k)" }
      return Short $val
    }
  }
  ''
}

function Extract-File($x) {
  if (-not $x -or $x -is [string]) { return $null }
  foreach ($k in 'file_path', 'notebook_path', 'path') {
    if ($x.$k -and "$($x.$k)".Length -gt 0) {
      $v = "$($x.$k)"
      try { return [IO.Path]::GetFileName($v) } catch { return Short $v 40 }
    }
  }
  return $null
}

# Claude Code names the tool mcp__crewfloor__wait. How Codex records it is unconfirmed, so accept
# the server in the name or the namespace, and a real call in an exec script.
function Test-BridgeWait($name, $space, $x) {
  if ("$space.$name" -match '(^|[\W_])crewfloor[\W_]+wait$') { return $true }
  if ($name -cne 'exec' -or $x -isnot [string]) { return $false }
  # Comments and quoted text, such as a search command, may only mention the call.
  $script = [regex]::Replace($x, '//[^\r\n]*|/\*[\s\S]*?\*/|"(?:\\.|[^"\\])*"|''(?:\\.|[^''\\])*''|`(?:\\.|[^`\\])*`', ' ')
  if ($script -cmatch '\btools\.mcp__crewfloor__wait\s*\(') { return $true }
  # Codex can save a wait as a helper and load that, so the call has no name here. Only a script
  # that names no tool itself counts, and the store then has to confirm it.
  if ($script -cnotmatch '\btools\b' -and $script -cmatch '\bload\s*\(') { return 'hidden' }
  return $false
}

# A call moved to the background gets a result at once, but the wait itself goes on.
function Test-WaitGoesOn($line) {
  return $line -match 'background|running with cell' -and !(Test-WaitAnswer $line)
}
function Test-WaitAnswer($line) { return $line -match '"arrived\\*"\s*:\s*(?:true|false)' }

function Get-RowTicks($row) {
  try { return [DateTimeOffset]::Parse("$($row.timestamp)", [Globalization.CultureInfo]::InvariantCulture).UtcTicks } catch { return [long]0 }
}

function Parse($f, $source, $tailBytes = 262144) {
  # A project slug may itself contain the word "subagents".
  $sub = [bool]($f.FullName -match '[/\\]subagents[/\\][^/\\]+\.jsonl$')
  $parentId = ''
  if ($sub -and $f.FullName -match '([0-9a-f]{8}-[0-9a-f-]{27})[/\\]subagents[/\\]') {
    $parentId = $matches[1]
  }
  $a = @{
    id = $f.FullName
    sessionKey = $f.BaseName
    source = $source
    kind = 'think'
    now = 'Thinking'
    task = ''
    project = ''
    cwd = ''
    started = ''
    branch = ''
    model = ''
    pending = $false
    tokens = 0
    inTok = 0
    cacheTok = 0
    writeTok = 0
    usageScope = 'latest'
    contextLimit = 0
    edits = @()
    editTimes = @{}
    outTok = 0
    toolCount = 0
    errors = 0
    lastError = ''
    sub = $sub
    parentId = $parentId
    files = @()
    log = @()
    reason = ''
    apiError = $false
    listening = $false
    awaiting = $false
    mayListen = $false
    atWait = $false
    hiddenWait = [long]0
    waits = @{}
    waitsOver = @()
    waitsEnded = [long]0
  }
  $log = New-Object System.Collections.Generic.List[string]
  $files = New-Object System.Collections.Generic.List[string]
  $head = Chunk $f.FullName 65536 $false
  if ($head -match '"cwd"\s*:\s*"((?:\\.|[^"\\])*)"') {
    $a.cwd = $matches[1] -replace '\\\\', '\'
    try { $a.project = Split-Path $a.cwd -Leaf } catch {}
  }
  if ($head -match '"timestamp"\s*:\s*"([^"]+)"') { $a.started = $matches[1] }
  if ($head -match '"gitBranch"\s*:\s*"([^"]+)"') { $a.branch = $matches[1] }
  if ($head -match '"branch"\s*:\s*"([^"]+)"') { if (-not $a.branch) { $a.branch = $matches[1] } }
  if ($source -eq 'codex') {
    $header=($head -split "\n",2)[0]
    if ($header -match '"subagent"\s*:\s*\{\s*"other"\s*:\s*"guardian"') { $a.internal=$true; return $a }
    if ($header -match '"id"\s*:\s*"([a-f0-9-]{36})"') { $a.threadId=$matches[1] }
    if ($header -match '"source"\s*:\s*\{\s*"subagent"') { $a.sub=$true }
    if ($a.sub -and $header -match '"parent_thread_id"\s*:\s*"([a-f0-9-]{36})"') { $a.parentId=$matches[1] }
    if ($header -match '"agent_nickname"\s*:\s*"([^"]+)"') { $a.providerName=Short $matches[1] 128 }
    if ($header -match '"agent_role"\s*:\s*"([^"]+)"') { $a.providerRole=Short $matches[1] 50 }
  }

  # A Claude name may occur only near the start of a long session.
  if ($source -eq 'claude' -and $f.Length -gt $tailBytes) {
    foreach ($line in ($head -split "\n")) {
      if ($line -notmatch '"(agentName|customTitle)"') { continue }
      try { $row=$line | ConvertFrom-Json -ErrorAction Stop } catch { continue }
      if ($row.isSidechain -and !$a.sub) { continue }
      if ($row.agentName) { $a.providerName=Short $row.agentName 128 }
      if (!$a.sub -and $row.customTitle) { $a.providerName=Short $row.customTitle 128 }
    }
  }

  $errs = 0
  $ended = 'finished'
  $calls = @{} # Unanswered in this turn. The value says whether it is a bridge wait.
  $eventsSeen = 0
  foreach ($line in ((Chunk $f.FullName $tailBytes $true) -split "`n")) {
    if (-not $line -or $line.Length -lt 2) { continue }
    try { $j = $line | ConvertFrom-Json -ErrorAction Stop } catch { continue }
    if ($source -eq 'claude' -and $j.isSidechain -and !$a.sub) { continue }
    # The end of a background call arrives as a notification that names the original call.
    if ($source -eq 'claude' -and $j.type -ne 'assistant' -and $line.Contains('task-notification')) {
      foreach ($m in [regex]::Matches($line, '(?:<|\\u003c)task-notification(?:>|\\u003e).*?(?:<|\\u003c)/task-notification')) {
        # The client names its own task, not the call. A session has one wait at a time, so this ends every earlier one.
        # Use the moment it was queued. The later copies can come after a new wait has begun.
        if ($j.type -eq 'queue-operation' -and $j.operation -eq 'enqueue' -and $m.Value -match 'MCP task \w+ \(crewfloor/wait\)') {
          $ended = Get-RowTicks $j
          foreach ($id in @($a.waits.Keys)) { if ($a.waits[$id] -le $ended) { $a.waits.Remove($id); $a.waitsOver += $id } }
          if ($ended) { $a.waitsEnded = $ended }
          continue
        }
        if ($m.Value -match 'status(?:>|\\u003e)(?:completed|failed|killed|stopped)' -and $m.Value -match 'tool-use-id(?:>|\\u003e)([\w-]+)') {
          $a.waits.Remove($matches[1]); $a.waitsOver += $matches[1]
        }
      }
    }
    if ($source -ne 'claude' -or ($j.type -in 'user','assistant' -and !$j.isMeta)) { $eventsSeen++ }
    $tools = @()
    if ($j.gitBranch -and "$($j.gitBranch)" -ne '') { $a.branch = "$($j.gitBranch)" }
    if ($source -eq 'claude') {
      if ($j.agentName) { $a.providerName=Short $j.agentName 128 }
      if (!$a.sub -and $j.customTitle) { $a.providerName=Short $j.customTitle 128 }
      $c = $j.message.content
      $u = $j.message.usage
      $synthetic=$j.message.model -eq '<synthetic>'
      if (!$synthetic -and $j.message.model) { $a.model = "$($j.message.model)" }
      if (!$synthetic -and $u) {
        $a.inTok = [int]$u.input_tokens
        $a.cacheTok = [int]$u.cache_read_input_tokens
        $a.writeTok = [int]$u.cache_creation_input_tokens
        $a.outTok = [int]$u.output_tokens
        $a.tokens = $a.inTok + $a.cacheTok + $a.writeTok + $a.outTok
      }
      if ($j.type -in 'user','assistant' -and !$j.isMeta) { $a.apiError = [bool]$j.isApiErrorMessage }
      if ($c -is [array]) {
        foreach ($b in $c) {
          if ($b.type -eq 'tool_result') {
            $calls.Remove("$($b.tool_use_id)")
            if ($b.is_error -or !(Test-WaitGoesOn $line)) { $a.waits.Remove("$($b.tool_use_id)"); $a.waitsOver += "$($b.tool_use_id)" }
            if ($b.is_error) {
              $errs++
              $errText = if ($b.content -is [string]) { $b.content } else {
                ($b.content | Where-Object { $_.type -eq 'text' } | Select-Object -First 1).text
              }
              if ($errText) { $a.lastError = Short $errText 120 }
            } else {
              $errs = 0
            }
          }
        }
      }
      if ($j.type -eq 'user' -and -not $j.isMeta) {
        if ($c -is [string] -or $c.type -notcontains 'tool_result') { $calls.Clear() }
        $t = if ($c -is [string]) { $c } else { ($c | Where-Object { $_.type -eq 'text' } | Select-Object -First 1).text }
        if ($t -match '^\[Request interrupted') {
          $a.kind = 'done'; $a.now = 'Stopped by you'; $a.pending = $false; $ended = 'stopped'
        } elseif ($t -notmatch '^\s*<') {
          if ($t) { $a.task = Short $t 220; $a.edits=@() }
          $a.kind = 'think'; $a.now = 'Thinking'; $a.pending = $false
        }
      } elseif ($j.type -eq 'assistant' -and $c -is [array]) {
        foreach ($b in $c) {
          if ($b.type -eq 'tool_use') {
            $tools += ,@($b.name, $b.input)
            $calls["$($b.id)"] = Test-BridgeWait $b.name
            if ($calls["$($b.id)"]) { $at = Get-RowTicks $j; if ($at) { $a.waits["$($b.id)"] = $at } }
          } elseif ($b.type -eq 'text') {
            $a.now = Short $b.text
            $a.kind = if ($a.apiError -or $j.message.stop_reason -eq 'end_turn') { 'done' } else { 'think' }
            if ($a.kind -eq 'done') { $calls.Clear() }
            $ended = if ($a.apiError) { 'failed' } else { 'finished' }
          }
        }
      }
    } else {
      $p = $j.payload
      if (-not $p) { continue }
      $type = "$($p.type)"
      if ($p.model) { $a.model = "$($p.model)" }
      if ($p.git -and $p.git.branch) { $a.branch = "$($p.git.branch)" }
      if ($type -eq 'token_count' -and $p.info -and $p.info.last_token_usage) {
        $lu = $p.info.last_token_usage
        $usage = $lu
        if ($p.info.total_token_usage) { $usage = $p.info.total_token_usage; $a.usageScope = 'session' }
        $a.cacheTok = [long]$usage.cached_input_tokens
        $a.inTok = [Math]::Max([long]0, ([long]$usage.input_tokens - $a.cacheTok))
        $a.outTok = [long]$usage.output_tokens
        $a.tokens = [long]$lu.total_tokens
        if ($p.info.total_token_usage) {
          $a.sessionTokens = [long]$usage.total_tokens
          if (!$a.sessionTokens) { $a.sessionTokens=$a.inTok+$a.cacheTok+$a.outTok }
        }
        if ($null -ne $p.rate_limits.secondary.used_percent) {
          $a.secondaryUsed=$p.rate_limits.secondary.used_percent
          $a.secondaryReset=$p.rate_limits.secondary.resets_at
          $a.secondaryWindow=$p.rate_limits.secondary.window_minutes
        }
        $a.contextLimit = [long]$p.info.model_context_window
        if ($null -ne $p.rate_limits.primary.used_percent) {
          $a.rateWindow=$p.rate_limits.primary.window_minutes
          $a.rateUsed = $p.rate_limits.primary.used_percent
          $a.rateReset = $p.rate_limits.primary.resets_at
        }
      }
      if ($type -in 'user_message','task_started','task_complete','turn_aborted') { $calls.Clear() }
      if ($type -eq 'user_message') {
        $a.edits=@()
        $a.task = Short $p.message 220; $a.kind = 'think'; $a.now = 'Thinking'; $a.pending = $false
      } elseif ($type -eq 'task_started') {
        $a.edits=@()
        $a.kind = 'think'; $a.now = 'Thinking'
      } elseif ($type -eq 'task_complete' -or $type -eq 'turn_aborted') {
        $a.kind = 'done'; $a.now = if ($type -eq 'turn_aborted') { 'Turn aborted' } else { 'Finished the turn' }; $a.pending = $false
        $ended = if ($type -eq 'turn_aborted') { 'stopped' } else { 'finished' }
        if ($type -eq 'turn_aborted') { $a.waits = @{}; $a.waitsOver += '*' } # Nobody is left to receive the answer.
      } elseif ($type -eq 'agent_message') {
        $a.now = Short $p.message
      } elseif ($type -like '*_output') {
        $a.pending = $false; $a.kind = 'think'
        $calls.Remove("$($p.call_id)")
        # A yielded exec cell can return the answer under a later call. A session has only one wait at a time.
        if (Test-WaitAnswer $line) { $a.waits = @{}; $a.waitsOver += '*' }
        elseif ($p.call_id -and !(Test-WaitGoesOn $line)) { $a.waits.Remove("$($p.call_id)"); $a.waitsOver += "$($p.call_id)" }
        if ($p.output -and "$($p.output)" -match 'exit code[: ]+([1-9]\d*)') {
          $errs++
          $a.lastError = Short "$($p.output)" 120
        } elseif ($p.output) {
          $errs = 0
        }
      } elseif ($type -match '^(function|custom_tool|local_shell|web_search)_call$') {
        $name = if ($p.name) { $p.name } else { $type }
        $x = if ($p.arguments) {
          try { $p.arguments | ConvertFrom-Json -ErrorAction Stop } catch { $p.arguments }
        } elseif ($p.input) { $p.input } else { $p.action }
        $tools += ,@($name, $x)
        if ($p.call_id) {
          $calls["$($p.call_id)"] = Test-BridgeWait $name $p.namespace $x
          if ($calls["$($p.call_id)"] -is [string]) { $hiddenAt = Get-RowTicks $j }
          elseif ($calls["$($p.call_id)"]) { $at = Get-RowTicks $j; if ($at) { $a.waits["$($p.call_id)"] = $at } }
        }
      }
    }
    foreach ($t in $tools) {
      $a.toolCount++
      $a.kind = Kind $t[0]
      $a.now = ("$($t[0])  " + (Detail $t[1])).Trim()
      $a.pending = $t[0] -ne 'web_search_call'
      if ($a.kind -eq 'type' -or $a.kind -eq 'read') {
        $fn = Extract-File $t[1]
        if ($a.kind -eq 'type') {
          $edits = @()
          if ($fn) { $edits += @($t[1].file_path,$t[1].path,$t[1].notebook_path) }
          if ($t[1] -is [string] -and $t[0] -match 'patch') {
            foreach ($m in [regex]::Matches($t[1], '(?m)^\*\*\* (?:Update|Add|Delete) File: (.+)$')) {
              $edits += $m.Groups[1].Value.Trim()
            }
          }
          foreach ($edit in $edits) {
            if (!$edit -or !$a.cwd) { continue }
            try {
              $path = [IO.Path]::GetFullPath([IO.Path]::Combine($a.cwd, "$edit"))
              if ($a.edits -notcontains $path -and $a.edits.Count -lt 32) { $a.edits += $path }
              $a.editTimes[$path] = Get-RowTicks $j
              if (!$fn) { $fn = [IO.Path]::GetFileName($path) }
            } catch {}
          }
        }
        if ($fn -and -not $files.Contains($fn)) {
          $files.Add($fn)
          if ($files.Count -gt 6) { $files.RemoveAt(0) }
        }
      }
      $log.Add($a.now)
    }
  }

  # A huge line or bookkeeping rows can fill the tail. Retry once with 1 MB.
  if ($eventsSeen -eq 0 -and $tailBytes -lt 1048576 -and $f.Length -gt $tailBytes) {
    return Parse $f $source 1048576
  }

  if ($source -eq 'claude' -and !$eventsSeen) { $a.noTurnInTail=$true }
  $a.errors = $errs
  $a.reason = if ($a.kind -eq 'wait') { 'question' } elseif ($a.kind -eq 'done') { $ended } else { '' }
  # The turn is blocked on the bridge when nothing but the wait is unanswered.
  $a.atWait = $calls.Count -gt 0 -and $calls.Values -notcontains $false
  $a.hiddenWait = if (@($calls.Values | Where-Object { $_ -is [string] }).Count) { $hiddenAt } else { [long]0 }
  if ($errs -ge 3 -and $a.kind -notin 'done','wait' -and (!$a.atWait -or $a.hiddenWait)) {
    $a.kind = 'wait'; $a.reason = 'stuck'
    $a.now = "Stuck: $errs failed steps in a row"
  }
  $a.files = @($files.ToArray())
  $a.log = @($log.ToArray() | Select-Object -Last 10)
  return $a
}

# Match the project key used by the bridge store.
function Get-FolderKey($cwd) {
  try { return [IO.Path]::GetFullPath("$cwd").TrimEnd('\').ToLowerInvariant() } catch { return '' }
}

$bridgeSeen = @{}
function Get-BridgeState($cwd) {
  $now = [DateTime]::UtcNow
  # A waiting server writes to the store every minute, and its row lasts two. An older file holds no live row.
  $changed = [IO.File]::GetLastWriteTimeUtc((Join-Path $state 'bridge.sqlite'))
  if ($changed.AddSeconds(120) -le $now) { return }
  $key = Get-FolderKey $cwd
  $seen = $bridgeSeen[$key]
  if (!$seen -or $now -ge $seen.next -or (!$seen.failed -and $seen.stamp -ne $changed.Ticks)) {
    $reply = Invoke-NodeWorker 'bridge.cjs' 'Agent bridge' @{ op = 'list'; cwd = $cwd } $pollLimit
    if ($reply.ok -eq $true) {
      $seen = @{ key = $key; enabled = $reply.enabled -eq $true; until = $reply.listeningUntil; next = [DateTime]::UtcNow.AddSeconds(30) }
    } else {
      # Keep the last answer for one short retry. Each row still ends at its own time.
      $seen = @{ key = $key; enabled = $seen.enabled; until = $seen.until; next = [DateTime]::UtcNow.AddSeconds(10); failed = $true }
    }
    $seen.stamp = $changed.Ticks
    $bridgeSeen[$key] = $seen
  }
  return $seen
}

# A session in a subfolder uses the server of the nearest connected folder above it.
function Get-BridgeProject($cwd) {
  $found = Get-BridgeState $cwd
  if (!$found -or $found.enabled -or $null -eq $found.enabled) { return $found } # Off here, not merely unread
  $folders = @(Get-LocalFolders | ForEach-Object { Get-FolderKey $_ })
  $path = $found.key
  while ($path = [IO.Path]::GetDirectoryName($path)) {
    if ($folders -notcontains $path) { continue }
    $found = Get-BridgeState $path
    if ($found.enabled) { return $found }
  }
}

# The store knows the provider and folder, not the session. A closed session can leave an open call behind,
# so with several callers nobody is shown as listening and all of them may be.
function Set-Listening($agents) {
  $since = [DateTime]::UtcNow.AddMinutes(-30).Ticks # The bridge ends every wait after 25 minutes.
  $callers = @{}
  $hidden = @{}
  foreach ($a in $agents) {
    $unnamed = $a.hiddenWait -gt $since -and $a.atWait
    $open = @($a.waits.Values | Where-Object { $_ -gt $since }).Count
    $a.Remove('waits')
    # An ended Codex turn cannot receive the answer, even before its transcript says so.
    if ((!$open -and !$unnamed) -or $a.sub -or !$a.cwd -or ($a.source -eq 'codex' -and $a.reason -in 'stopped','failed')) { continue }
    $project = Get-BridgeProject $a.cwd
    if ($project.until.($a.source) -gt [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) {
      $key = "$($a.source)|$($project.key)"
      if ($open) { $callers[$key] += @(, $a) } else { $hidden[$key] += @(, $a) }
    }
  }
  # Someone here is listening and nobody made a visible call, so a single unnamed one must be it.
  foreach ($key in @($hidden.Keys)) { if (!$callers[$key] -and $hidden[$key].Count -eq 1) { $callers[$key] = $hidden[$key] } }
  foreach ($group in $callers.Values) {
    if ($group.Count -gt 1) { foreach ($a in $group) { $a.mayListen = $true }; continue }
    $a = $group[0]
    $a.listening = $true
    $a.awaiting = $a.kind -in 'done','quiet' -or ($a.kind -ne 'wait' -and $a.atWait)
    if ($a.awaiting) { $a.now = 'Waiting for the other agent' }
  }
  foreach ($a in $agents) { $a.Remove('atWait'); $a.Remove('hiddenWait') }
}

function Get-Agents {
  Update-DesktopStatus
  $script:internalCount=0
  $out = @()
  $nowUtc = [DateTime]::UtcNow
  $pending = @{}
  foreach ($file in Get-ChildItem -LiteralPath $state -Filter '*.ask' -File) {
    if (($nowUtc - $file.LastWriteTimeUtc).TotalSeconds -ge 90 -or $file.Name -notmatch '^(.+)\.([a-f0-9]{32})\.ask$') { continue }
    $base = $matches[1]
    try {
      $detail = [IO.File]::ReadAllText($file.FullName) | ConvertFrom-Json -ErrorAction Stop
      if ($detail.requestId -ceq $matches[2] -and -not (Test-Path -LiteralPath "$state\$base.$($detail.requestId).answer")) {
        if (!$pending.ContainsKey($base)) { $pending[$base] = @() }
        $pending[$base] += $detail
      }
    } catch { continue }
  }
  # Build the recent marker index once. Old files usually need no other I/O.
  # A session without activity leaves the floor after 30 minutes. A finished one stays longer, so its result is not missed.
  $cutoff=$nowUtc.AddMinutes(-30)
  $kept=$nowUtc.AddHours(-4)
  $late=@()
  $signals=@{}
  foreach ($marker in Get-ChildItem -LiteralPath $state -File -Filter '*.hooked') {
    if ($marker.LastWriteTimeUtc -ge $cutoff) { $signals[$marker.BaseName]=$marker.LastWriteTimeUtc }
  }
  # An idle Claude Code session in a connected project keeps this file fresh while it can be woken. See bridge-turn.cjs.
  $standby=@{}
  foreach ($marker in Get-ChildItem -LiteralPath $state -File -Filter '*.standby') {
    if ($marker.LastWriteTimeUtc -lt $nowUtc.AddSeconds(-70)) { continue }
    try { $record=[IO.File]::ReadAllText($marker.FullName) | ConvertFrom-Json -ErrorAction Stop } catch { continue }
    if (!$record.busy) { $standby[$marker.BaseName]=$record }
  }
  foreach ($src in @(@('claude', (Join-Path $claude 'projects')), @('codex', (Join-Path $codex 'sessions')))) {
    if (-not (Test-Path $src[1])) { continue }
    foreach ($f in Get-ChildItem $src[1] -Recurse -Filter *.jsonl -File) {
      $mtime = $f.LastWriteTimeUtc
      $live=if ($src[0] -eq 'codex') { $desktopRows[$f.Name] }
      if ($live.internal -and !$pending.ContainsKey($f.BaseName)) { $script:internalCount++; continue }
      if (($mtime -lt $kept -or ($mtime -lt $cutoff -and $f.FullName -like '*\subagents\*')) -and !$live -and !$signals.ContainsKey($f.BaseName) -and !$pending.ContainsKey($f.BaseName) -and !$standby[$f.BaseName].open) {
        $cache.Remove($f.FullName)
        continue
      }
      $mark = Join-Path $state $f.BaseName
      $seen=$mtime
      if ($live.at) {
        $turnTime=[DateTimeOffset]::FromUnixTimeMilliseconds($live.at).UtcDateTime
        if ($turnTime -gt $seen) { $seen=$turnTime }
      }
      $hookTime=[IO.File]::GetLastWriteTimeUtc("$mark.hooked")
      if ($hookTime -gt $seen) { $seen=$hookTime }
      $age=[Math]::Max(0,($nowUtc-$seen).TotalSeconds)
      # Parallel Claude activity advances the transcript even while the CLI is waiting.
      # Keep the existing session horizon as a fallback for missing terminal events.
      $waitSince = if ($src[0] -eq 'claude') { $cutoff } else { $mtime.AddSeconds(-5) }
      $asking = [IO.File]::GetLastWriteTimeUtc("$mark.wait") -ge $waitSince
      $stays = $pending.ContainsKey($f.BaseName) -or $standby[$f.BaseName].open
      if ($age -gt 14400 -and !$stays) {
        $cache.Remove($f.FullName)
        continue
      }

      # Stay hidden if explicitly dismissed/fired until the file gets genuinely newer activity
      $gone = "$mark.gone"
      if (Test-Path $gone) {
        $goneTime = [IO.File]::GetLastWriteTimeUtc($gone)
        if ($seen -le $goneTime.AddSeconds(2)) { continue }
        Remove-Item $gone -Force
      }
      $hiddenTs = $meta.hidden[$f.BaseName]
      if ($hiddenTs) {
        try {
          if ($seen -le ([DateTime]::Parse($hiddenTs).ToUniversalTime().AddSeconds(2))) { continue }
          $meta.hidden.Remove($f.BaseName)
          Save-Meta
        } catch {}
      }

      try {
        $fi = New-Object IO.FileInfo $f.FullName
        $len = $fi.Length
        $old = $cache[$f.FullName]
        if (-not $old -or $old.len -ne $len -or $old.mtime -ne $mtime.Ticks) {
          $d = Parse $f $src[0]
          if (!$d.tokens -and $old) {
            foreach ($key in 'tokens','inTok','cacheTok','writeTok','outTok','usageScope','contextLimit','sessionTokens','rateUsed','rateReset','rateWindow','secondaryUsed','secondaryReset','secondaryWindow') {
              $d[$key] = $old.data[$key]
            }
          }
          if ($old -and $len -ge $old.len -and $src[0] -eq 'claude') {
            if (!$d.providerName) { $d.providerName=$old.data.providerName }
            if ($d.noTurnInTail) {
              foreach ($field in 'kind','now','reason','apiError','atWait','hiddenWait','pending','lastError','errors','edits','files','log') { $d[$field]=$old.data[$field] }
            }
          }
          # Edits from earlier turns still matter to another agent in the same folder. Keep those that scrolled out of the tail too.
          $hour=$nowUtc.AddHours(-1).Ticks
          if ($old -and $len -ge $old.len) { foreach ($path in $old.data.editTimes.Keys) { if (!$d.editTimes.ContainsKey($path)) { $d.editTimes[$path]=$old.data.editTimes[$path] } } }
          foreach ($path in @($d.editTimes.Keys)) { if ($d.editTimes[$path] -lt $hour) { $d.editTimes.Remove($path) } }
          # An open call can scroll out of the part that was read. After a bigger jump its answer may be missing too.
          if ($old -and $len -ge $old.len -and $len - $old.len -le 262144 -and $d.waitsOver -notcontains '*') {
            foreach ($id in @($old.data.waits.Keys)) {
              if ($d.waitsOver -notcontains $id -and $old.data.waits[$id] -gt $d.waitsEnded) { $d.waits[$id] = $old.data.waits[$id] }
            }
          }
          $d.Remove('waitsOver'); $d.Remove('waitsEnded')
          if (-not $d.task -and $old) { $d.task = $old.data.task }
          if (-not $d.cwd -and $old) { $d.cwd = $old.data.cwd; $d.project = $old.data.project }
          if (-not $d.started -and $old) { $d.started = $old.data.started }
          if (-not $d.branch -and $old) { $d.branch = $old.data.branch }
          if (-not $d.model -and $old) { $d.model = $old.data.model }
          $old = @{ len = $len; mtime = $mtime.Ticks; data = $d }
          $cache[$f.FullName] = $old
          if ($d.cwd) { Remember-Project $src[0] $d.cwd }
        }
        $a = $old.data.Clone()
        if ($a.internal -and !$pending.ContainsKey($f.BaseName)) { $script:internalCount++; continue }
        $a.age = [int]$age
        $a.revision = [string]$mtime.Ticks
        if ($a.threadId -and !$a.providerName -and $sessionTitles[$a.threadId]) { $a.providerName=$sessionTitles[$a.threadId] }
        Set-TurnStatus $a $live $mtime
        if ($a.signal -eq 'Codex desktop' -and $a.kind -eq 'done') {
          $a.reason=switch ($live.status) { 'interrupted' { 'stopped' } 'failed' { 'failed' } default { 'finished' } }
        }
        # Desktop history can already show a newer turn or another step than the transcript.
        if ($a.signal -eq 'Codex desktop' -and ($live.started -gt ([DateTimeOffset]$mtime).ToUnixTimeMilliseconds()+1000 -or
            (!$live.finishedItem -and $live.item -in 'commandExecution','fileChange','webSearch','collabAgentToolCall','agentMessage'))) { $a.atWait=$false }
        $hour=$nowUtc.AddHours(-1).Ticks
        $a.earlierEdits=@($a.editTimes.Keys | Where-Object { $a.editTimes[$_] -ge $hour -and $a.edits -notcontains $_ } | Sort-Object { $a.editTimes[$_] } -Descending | Select-Object -First 32)
        $a.Remove('editTimes')
        Set-OfficeName $a
        if (Test-Path -LiteralPath "$mark.hooked") {
          $a.hookAge=[int][Math]::Max(0,($nowUtc-$hookTime).TotalSeconds)
          if (Test-Path -LiteralPath "$mark.event") {
            $event=[IO.File]::ReadAllText("$mark.event")
            if ($event -eq 'Stop:continue') { $a.lastHookEvent='Stop' }
            elseif ($event -in 'UserPromptSubmit','Stop','PreToolUse','PostToolUse','PostToolUseFailure','PermissionRequest','Interrupt') { $a.lastHookEvent=$event }
            if ($hookTime -gt $mtime -and (!$live -or $hookTime -gt $turnTime.AddSeconds(1))) {
              if ($event -eq 'Stop') { $a.kind='done'; $a.now='Finished the turn'; $a.pending=$false; $a.reason=if ($a.apiError) { 'failed' } else { 'finished' } }
              elseif ($event -eq 'Interrupt') { $a.kind='done'; $a.now='Interrupted'; $a.pending=$false; $a.reason='stopped' }
              elseif ($event -in 'UserPromptSubmit','PreToolUse','PostToolUse','PostToolUseFailure','Stop:continue') {
                $a.kind=if ($event -eq 'PreToolUse') { 'run' } else { 'think' }
                $a.now='Turn in progress'
                if ($event -in 'UserPromptSubmit','Stop:continue') { $a.atWait=$false }
              }
            }
          }
          $a.hookVersion = [IO.File]::ReadAllText("$mark.hooked").Trim()
          if ($a.hookVersion -ne '2.2') { $a.hookVersion = 'legacy' }
        }
        if (Test-Path -LiteralPath "$mark.pass") {
          try {
            $grant = [IO.File]::ReadAllText("$mark.pass") | ConvertFrom-Json -ErrorAction Stop
            if ($grant.session -ceq $a.id -and $grant.cwd -ceq $a.cwd -and [DateTimeOffset]::Parse($grant.until) -gt [DateTimeOffset]::UtcNow) {
              $a.grant = $grant
            }
          } catch {}
        }
        if ($meta.desks.ContainsKey($f.BaseName)) { $a.desk = $meta.desks[$f.BaseName] }

        if ($asking) {
          $a.kind = 'wait'
          $asked = "$(Get-Content "$mark.wait" -TotalCount 1)"
          $a.now = "Waiting for your approval: $asked"
          # Claude Code also raises a permission request to show a question or a plan.
          $a.reason = if ((Kind $asked) -eq 'wait') { 'question' } else { 'approval' }
        } elseif ($age -gt 180 -and $a.kind -notin 'done','wait') {
          $a.kind='quiet'
          $a.now='No recent signal. Completion unconfirmed.'
        }
        $a.hooked = $null -ne $a.hookAge -and $a.hookAge -lt 1800
        # Listening in the background costs nothing, so a finished turn still shows as finished unless shared work is out.
        if ($standby[$f.BaseName] -and !$a.sub -and $a.kind -in 'done','quiet') {
          $a.background=$a.listening=$a.hooked=$true
          if ($standby[$f.BaseName].open) { $a.awaiting=$true; $a.now='Waiting for the other agent' }
        }
        $old.current=$a
        $a.queued = Test-Path -LiteralPath "$mark.msg"
        if ($a.queued) {
          $a.delivery=if ([IO.File]::GetLastWriteTimeUtc("$mark.msg") -lt $nowUtc.AddMinutes(-30)) { 'Expired' } else { 'Queued' }
          $a.queued=($a.delivery -eq 'Queued')
        } elseif (Test-Path -LiteralPath "$mark.receipt") {
          try {
            $receipt=[IO.File]::ReadAllText("$mark.receipt") | ConvertFrom-Json -ErrorAction Stop
            if ($receipt.state -in 'Picked up','Expired') {
              $a.delivery=$receipt.state; $a.deliveryAt=$receipt.at
            }
          } catch {}
        }
        if ($pending.ContainsKey($f.BaseName)) {
          $a.kind = 'wait'
          $a.requests = $pending[$f.BaseName]
          $a.askDetail = $a.requests[0]
          $a.ask = $a.askDetail.text
          $a.now = 'Wants your approval'
          $a.reason = if ((Kind $a.askDetail.tool) -eq 'wait') { 'question' } else { 'approval' }
        }
        if ($a.kind -notin 'wait','done') { $a.reason = '' }
        $a.Remove('apiError')
        if ($age -gt 1800 -and !$stays) {
          # Something to look at, or a question that only the user can answer.
          if (!$a.sub -and ($a.kind -eq 'done' -or ($a.kind -eq 'wait' -and $a.reason -eq 'question'))) { $late += $a }
          continue
        }
        $out += $a
      } catch {
        Write-Log "Get-Agents error on $($f.FullName): $($_.Exception.Message)"
      }
    }
  }
  $out += @($late | Sort-Object { $_.age } | Select-Object -First 8)
  Set-Listening $out
  return $out
}

$officeRoot = Split-Path -Parent $page
. (Join-Path $PSScriptRoot 'local-checks.ps1')
. (Join-Path $PSScriptRoot 'presence.ps1')
. (Join-Path $PSScriptRoot 'operations.ps1')
. (Join-Path $PSScriptRoot 'git-jobs.ps1')
. (Join-Path $PSScriptRoot 'workflow.ps1')
. (Join-Path $PSScriptRoot 'node.ps1')
. (Join-Path $PSScriptRoot 'memory.ps1')
. (Join-Path $PSScriptRoot 'bridge.ps1')
. (Join-Path $PSScriptRoot 'setup.ps1')

function Quote-Arg($s) {
  if ("$s" -match '[\s"]') { return '"' + ("$s" -replace '"', '\"') + '"' }
  return "$s"
}

function Run($source, $cwd, $id, $text, $model = '', $mode = '', $target = '', $brief = $false, $timeoutMinutes = 0, $usd = 0) {
  if (!(Test-LaunchLimit $timeoutMinutes)) { return 'Choose a whole number of minutes from 0 to 240.' }
  $exe = Find-Cli $source
  if (-not $exe -and (Get-CliStatus $source $exe) -eq 'desktop') { return $desktopOnly }
  if (-not $exe) { return "Could not find the '$source' CLI on PATH or standard install folders." }
  if (-not $cwd -or -not (Test-Path -LiteralPath $cwd -PathType Container)) { return "Project folder not found: $cwd" }
  $in = Join-Path $state "$([guid]::NewGuid()).prompt"
  try { [IO.File]::WriteAllText($in, $text, $utf8NoBom) }
  catch { return 'Could not prepare launch input.' }

  $cliArgs = @()
  $session = $id
  if ($mode -and $source -eq 'codex') {
    $cliArgs = @('exec','--ephemeral','--no-read-memories','--no-subagents','--web-search','disabled','--sandbox','read-only','--skip-git-repo-check','-')
  } elseif ($mode -and $source -eq 'claude') {
    $cliArgs = @('-p','--restricted','--no-session-persistence','--permission-mode','dontAsk','--disallowedTools','mcp__*','--tools','Read,Glob,Grep')
  } elseif ($source -eq 'claude') {
    $cliArgs += @('-p', '--permission-mode', 'acceptEdits')
    if ($model -and $model -match '^[a-zA-Z0-9._-]+$') { $cliArgs += @('--model', $model) }
    if ($usd -gt 0) { $cliArgs += @('--max-budget-usd', ([double]$usd).ToString([Globalization.CultureInfo]::InvariantCulture)) }
    if ($id) { $cliArgs += @('--resume', $id) }
    else {
      $session = [guid]::NewGuid().ToString()
      $cliArgs += @('--session-id', $session)
    }
  } else {
    if ($id) {
      $cliArgs += @('exec', 'resume', $id, '-c', 'sandbox_mode=workspace-write', '--skip-git-repo-check')
      if ($model -and $model -match '^[a-zA-Z0-9._-]+$') { $cliArgs += @('-m', $model) }
      $cliArgs += '-'
    } else {
      $cliArgs += @('exec', '--json', '--sandbox', 'workspace-write', '--skip-git-repo-check')
      if ($model -and $model -match '^[a-zA-Z0-9._-]+$') { $cliArgs += @('-m', $model) }
      $cliArgs += '-'
    }
  }

  if ($brief -and $source -eq 'codex' -and !$id) {
    $cliArgs = @($cliArgs[0..($cliArgs.Length-2)]) + @('--effort','low','--verbosity','low','-')
  }
  $marker = $env:CREWFLOOR_RUN
  try {
    # Sessions started here cannot use the dashboard's bridge commands to start more.
    $env:CREWFLOOR_RUN = '1'
    $ext = [IO.Path]::GetExtension($exe).ToLowerInvariant()
    # A bare "-" is rejected by Windows PowerShell -File. Codex also accepts
    # a piped prompt when the positional prompt argument is omitted.
    if ($ext -eq '.ps1' -and $cliArgs[-1] -eq '-') { $cliArgs = $cliArgs[0..($cliArgs.Length-2)] }
    $argLine = ($cliArgs | ForEach-Object { Quote-Arg $_ }) -join ' '
    if ($ext -eq '.cmd' -or $ext -eq '.bat') {
      $argLine = '/d /s /c ""' + $exe + '" ' + $argLine + '"'
      $exe = Join-Path $env:SystemRoot 'System32\cmd.exe'
    } elseif ($ext -eq '.ps1') {
      $argLine = '-NoProfile -ExecutionPolicy Bypass -File "' + $exe + '" ' + $argLine
      $exe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    }
    # A time limit needs an owned process, including when an earlier session is resumed.
    if (!$id -or $timeoutMinutes) {
      Start-OwnedLaunch $exe $argLine $in $source $cwd $session $mode $target $timeoutMinutes
      return $null
    }
    $proc = Start-Process $exe -ArgumentList $argLine -WorkingDirectory $cwd -RedirectStandardInput $in -RedirectStandardOutput "$in.out" -RedirectStandardError "$in.err" -WindowStyle Hidden -PassThru -ErrorAction Stop
    $null = $proc.Handle
    Add-Launch $proc $in $source $cwd $session $mode $target
    return $null
  } catch {
    if (!$proc) { [IO.File]::Delete($in) }
    Write-Log "Run error ($source in $cwd): $($_.Exception.Message)"
    return "Could not start $source. Check the CLI and working folder."
  } finally { $env:CREWFLOOR_RUN = $marker }
}

function New-OfficeWorktree($cwd, $source) {
  $git = Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (!$git) { throw 'Git not found on PATH.' }
  if (!(Test-Path -LiteralPath $cwd -PathType Container)) { throw 'Choose an existing repository folder.' }
  $root = & $git.Source -C $cwd rev-parse --show-toplevel 2>$null
  if ($LASTEXITCODE -ne 0 -or !$root) { throw 'Choose a Git repository with at least one commit.' }
  $root = [IO.Path]::GetFullPath($root)
  if ([IO.Path]::GetFullPath($cwd).TrimEnd('\') -ne $root.TrimEnd('\')) {
    throw "Select the repository root for isolation: $root"
  }
  $tag = "$source-$([guid]::NewGuid().ToString('N').Substring(0,8))"
  $dest = "$root-$tag"
  $branch = "office/$tag"
  # Windows PowerShell wraps native stderr (including Git progress) in error records.
  $ErrorActionPreference = 'Continue'
  $result = & $git.Source -C $root worktree add --quiet -b $branch $dest HEAD 2>&1
  if ($LASTEXITCODE -ne 0) { throw "Git worktree failed: $(Short ($result -join ' ') 220)" }
  return @{ cwd=$dest; branch=$branch }
}

function Queue-OfficeMessage($key,$body) {
  $path="$key.msg"
  if ([IO.File]::Exists($path) -and [IO.File]::GetLastWriteTimeUtc($path) -lt [DateTime]::UtcNow.AddMinutes(-30)) {
    [IO.File]::Delete($path)
  }
  [IO.File]::AppendAllText($path,"$body`n",$utf8NoBom)
}
function Act($q) {
  $action = "$($q.action)"
  if ($action -eq 'viewHookConfig') {
    # Never accept a path or editor from the browser.
    if ($q.source -cnotin 'claude','codex') { return @{ok=$false;message='Unknown provider.'} }
    $config=if ($q.source -eq 'codex') { Join-Path $codex 'hooks.json' } else { Join-Path $claude 'settings.json' }
    if (![IO.File]::Exists($config)) { return @{ok=$false;message='Hook settings file not found.'} }
    try {
      Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\notepad.exe') -ArgumentList ('"'+[IO.Path]::GetFullPath($config)+'"') -ErrorAction Stop
      return @{ok=$true;message='Opening hook settings in Notepad.'}
    } catch { return @{ok=$false;message='Could not open Notepad.'} }
  }
  if ($action -eq 'cancelLaunch') { return Stop-OfficeLaunch $q }
  if ($action -eq 'diffResult') { return Get-OfficeDiff $q.key }
  if ($action -eq 'memory') { return Invoke-ProjectMemory $q }
  if ($action -eq 'bridge') { return Invoke-ProjectBridge $q }
  if ($action -eq 'setup') { return Get-OfficeSetup $q }
  if ($action -eq 'repairHooks') { return Repair-OfficeHooks }
  if ($action -eq 'addFolder') { return Add-OfficeFolder $q }
  if ($action -eq 'removeFolder') { return Remove-OfficeFolder $q }
  if ($action -eq 'workflow') { return Change-Workflow $q }
  if ($action -eq 'localCheck') {
    $paths=@()
    if ($q.repeat) {
      $prior=$launches | Where-Object { $_.view.key -ceq $q.repeat -and $_.view.role -ceq $q.role -and $_.view.cwd -eq $q.cwd -and $_.view.scoped } | Select-Object -First 1
      if (!$prior.paths.Count) { return @{ok=$false;message='Check scope expired. Start a new check from Helpers.'} }
      $paths=$prior.paths
    }
    return Start-LocalCheck @{cwd=$q.cwd;role=$q.role} $paths
  }
  if ($action -eq 'saveRules') {
    $err = Save-Rules $q.rules
    if ($err) { return @{ message = $err; ok = $false } }
    Add-Activity 'auto' 'Rules' "Saved $($rules.Count) auto-approval rule(s)" '' ''
    return @{ message = "Saved $($rules.Count) rule(s)."; ok = $true }
  }

  if ($action -eq 'hire') {
    if (!(Test-LaunchLimit $q.timeoutMinutes)) { return 'Choose a whole number of minutes from 0 to 240.' }
    $cwd = "$($q.cwd)".Trim()
    $source = "$($q.source)".Trim()
    $text = "$($q.text)".Trim()
    $model = "$($q.model)".Trim()
    if (@('claude', 'codex') -notcontains $source -or -not $cwd -or -not $text) {
      return 'Pick a provider, a valid folder, and a first task.'
    }
    $suffix = ''
    if ($q.worktree -is [bool] -and $q.worktree) {
      $status = Get-CliStatus $source
      if ($status -eq 'desktop') { return $desktopOnly }
      if ($status -ne 'found') { return "Could not find the '$source' CLI." }
      try { $tree = New-OfficeWorktree $cwd $source } catch { return $_.Exception.Message }
      $cwd = $tree.cwd
      $suffix = " Worktree $($tree.branch) at $cwd"
    }
    $quick = $q.brief -is [bool] -and $q.brief
    $prompt = $text
    if ($quick) {
      $prompt = 'Small task. Read only relevant files, keep changes focused and run a targeted verification. Summarize the result and any remaining risk in at most 100 words. If the task requires a larger change, explain why and stop.' + [Environment]::NewLine + $text
    }
    $err = Run $source $cwd $null $prompt $model '' '' $quick $q.timeoutMinutes
    if ($err) { return "$err$suffix" }
    $launches[0].view.brief = $quick
    Remember-Project $source $cwd
    $projName = Split-Path $cwd -Leaf
    Add-Activity 'hire' 'New agent' (Short $text 90) $projName $source
    return "Launch requested. Check Review for status.$suffix"
  }

  if ($action -eq 'broadcast') {
    $text = "$($q.text)".Trim()
    if (-not $text) { return 'Type a message to broadcast.' }
    $count = 0
    foreach ($a in (Get-Agents)) {
      if ($a.sub -or -not $a.hooked -or ($a.kind -in 'done','quiet' -and (!$a.listening -or ($a.background -and !$a.awaiting)))) { continue }
      if ($q.cwd -and $q.cwd -ne $a.cwd) { continue }
      if ($null -ne $q.recipients -and $q.recipients -notcontains $a.id) { continue }
      $bk = Join-Path $state $a.sessionKey
      Queue-OfficeMessage $bk $text
      $count++
    }
    if ($count -eq 0) { return 'No active hooked agents to receive the broadcast.' }
    Add-Activity 'broadcast' "Leads ($count)" (Short $text 90) "$($q.cwd)" ''
    return "Broadcast queued for $count active agent(s)."
  }

  $c = $cache["$($q.id)"]
  if (-not $c) { return 'That agent is gone.' }
  $base = [IO.Path]::GetFileNameWithoutExtension($q.id)
  $k = Join-Path $state $base
  $label = Get-OfficeName $base
  $proj = $c.data.project
  $src = $c.data.source

  if ($action -eq 'sessionPass') {
    $current=if ($c.current) { $c.current } else { $c.data }
    return Set-SessionPass $current $k $q
  }
  if ($action -eq 'review') {
    $current=if ($c.current) { $c.current } else { $c.data }
    return Start-OfficeReview $current $q
  }
  if ($action -in 'allow','deny') {
    $rid = "$($q.requestId)"
    if ($rid -cnotmatch '^[a-f0-9]{32}$') { return 'Reload the office to review this request.' }
    $askFile = "$k.$rid.ask"
    $answerFile = "$k.$rid.answer"
    if (-not (Test-Path -LiteralPath $askFile) -or ([DateTime]::UtcNow - [IO.File]::GetLastWriteTimeUtc($askFile)).TotalSeconds -ge 90) {
      return 'Request expired. Check the original session.'
    }
    $reason = if ("$($q.reason)".Trim()) { "$($q.reason)".Trim() } else { 'Denied from Crewfloor' }
    $payload = ConvertTo-Json @{ behavior=$action; message=$reason } -Compress
    try {
      [IO.File]::WriteAllText("$answerFile.tmp",$payload,$utf8NoBom)
      [IO.File]::Move("$answerFile.tmp",$answerFile)
    } catch { return 'Unable to queue this decision. Refresh the office.' }
    if ($action -eq 'deny') {
      Add-Activity 'deny' $label "Denied: $(Short $reason 70)" $proj $src
      return 'Denial queued.'
    }
    Add-Activity 'allow' $label 'Approval queued' $proj $src
    return 'Approval queued.'
  }
  switch ($action) {
    'msg' {
      $text = "$($q.text)".Trim()
      if (-not $text) { return 'Type a message first.' }
      Queue-OfficeMessage $k $text
      Add-Activity 'msg' $label (Short $text 90) $proj $src
      if ($c.current.background) { 'Sent. It wakes this agent now.' } else { 'Queued. It arrives at the next step.' }
    }
    'rename' {
      $name = Short "$($q.name)" 28
      if ($name) { $meta.names[$base] = $name } else { $meta.names.Remove($base) }
      Save-Meta
      Add-Activity 'rename' $(if ($name) { $name } else { $label }) 'Renamed agent' $proj $src
      if ($name) { "Renamed to $name." } else { 'Back to its crew name.' }
    }
    'openFolder' {
      $cwd = $c.data.cwd
      if (-not $cwd -or -not (Test-Path -LiteralPath $cwd -PathType Container)) { return 'Folder not found.' }
      Start-Process 'explorer.exe' -ArgumentList "`"$cwd`"" | Out-Null
      "Opened folder $proj."
    }
    'openTerminal' {
      $cwd = $c.data.cwd
      if (-not $cwd -or -not (Test-Path -LiteralPath $cwd -PathType Container)) { return 'Folder not found.' }
      $wt = Get-Command 'wt.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($wt) {
        Start-Process $wt.Source -ArgumentList @('-d', "`"$cwd`"") | Out-Null
      } else {
        Start-Process 'powershell.exe' -WorkingDirectory $cwd | Out-Null
      }
      "Opened terminal in $proj."
    }
    'gitDiff' { return Start-OfficeDiff $c.data.cwd $c.data.branch $proj }
    'fire' {
      [IO.File]::WriteAllText("$k.fire", '', $utf8NoBom)
      [IO.File]::WriteAllText("$k.gone", [DateTime]::UtcNow.ToString('o'), $utf8NoBom)
      Remove-Item "$k.msg" -Force
      $tokK = [Math]::Round(($c.data.tokens / 1000.0), 1)
      Add-Activity 'fire' $label "Fired · shift: ${tokK}k tok, $($c.data.toolCount) tools" $proj $src
      'Fired.'
    }
    'dismiss' {
      $meta.hidden[$base] = [DateTime]::UtcNow.ToString('o')
      Save-Meta
      $tokK = [Math]::Round(($c.data.tokens / 1000.0), 1)
      Add-Activity 'dismiss' $label "Dismissed · shift: ${tokK}k tok, $($c.data.toolCount) tools" $proj $src
      'Dismissed.'
    }
    'resume' {
      if ($c.current -and ($c.current.kind -ne 'done' -or $c.current.sub)) { return 'Only a finished lead can be resumed.' }
      # Its session is still open, so a second process would work on the same conversation.
      if ($c.current.background -and !$c.current.awaiting) { return 'This session is still open. Send it a message instead.' }
      if ($c.current.listening -or $c.current.mayListen) { return 'This lead is waiting for the other agent. Send it a message instead.' }
      $id = [regex]::Match($base, '[0-9a-f]{8}-[0-9a-f-]{27}$').Value
      if (-not $id) { return 'This one cannot be restarted.' }
      Remove-Item "$k.fire", "$k.gone" -Force
      if ($meta.hidden.ContainsKey($base)) { $meta.hidden.Remove($base); Save-Meta }
      $err = Run $c.data.source $c.data.cwd $id "$($q.text)" "$($q.model)"
      if ($err) { return $err }
      Add-Activity 'resume' $label (Short "$($q.text)" 90) $proj $src
      'Resume requested. Check Review for status.'
    }
    default { 'Unknown action.' }
  }
}

# Buffer incomplete requests separately. No socket read waits for a browser
# which preconnected or has only supplied part of a request.
function Read-OfficeClient($pending) {
  $client=$pending.client
  # Poll signals either data or EOF. Check the byte count afterwards so
  # arriving data cannot be mistaken for a closed connection.
  if (!$client.Client.Poll(0,[Net.Sockets.SelectMode]::SelectRead)) { return }
  $available=$client.Available
  if (!$available) { throw 'Closed' }
  $count=[Math]::Min(65536,$available)
  $chunk=New-Object byte[] $count
  $read=$client.GetStream().Read($chunk,0,$count)
  if (!$read) { throw 'Closed' }
  $buffer=$pending.buffer
  $buffer.Write($chunk,0,$read)
  if (!$pending.request) {
    $text=[Text.Encoding]::ASCII.GetString($buffer.GetBuffer(),0,[int]$buffer.Length)
    $end=$text.IndexOf("`r`n`r`n",[StringComparison]::Ordinal)
    if ($end -gt 65536 -or ($end -lt 0 -and $text.Length -gt 65536)) { throw 'Headers too large' }
    if ($end -lt 0) { return }
    $lines=$text.Substring(0,$end) -split "`r`n"
    $parts=$lines[0] -split ' '
    if ($parts.Length -ne 3) { throw 'Bad request' }
    $headers=@{}
    for ($i=1;$i -lt $lines.Count;$i++) {
      $idx=$lines[$i].IndexOf(':')
      if ($idx -lt 1) { throw 'Bad header' }
      $name=$lines[$i].Substring(0,$idx).Trim()
      if ($name -in 'transfer-encoding' -or ($headers.ContainsKey($name) -and $name -in 'content-length','host','x-office-token')) { throw 'Invalid header' }
      $headers[$name]=$lines[$i].Substring($idx+1).Trim()
    }
    $length=0
    if ($headers.ContainsKey('content-length') -and ![int]::TryParse($headers['content-length'],[ref]$length)) { throw 'Invalid length' }
    if ($length -lt 0 -or $length -gt 2097152) { throw 'Bad length' }
    $pending.offset=$end+4
    $pending.length=$length
    $pending.request=@{method=$parts[0];path=($parts[1] -split '\?',2)[0];headers=$headers;body=''}
  }
  if ($buffer.Length -lt $pending.offset+$pending.length) { return }
  $pending.request.body=[Text.Encoding]::UTF8.GetString($buffer.GetBuffer(),$pending.offset,$pending.length)
  return $pending.request
}

function Open-OfficePage([switch]$PrintOnly) {
  # Only a local launch supplies a short-lived, single-use pairing code.
  $code=[guid]::NewGuid().ToString('N')
  $pairings[$code]=[DateTime]::UtcNow.AddSeconds(90)
  if ($PrintOnly) { Write-Output ($url+'#connect='+$code); return }
  Start-Process ($url+'#connect='+$code)
}

function Send-HttpResponse($stream, $statusCode, $statusText, $contentType, $bodyText) {
  $bodyBytes = if ($bodyText) { [Text.Encoding]::UTF8.GetBytes($bodyText) } else { New-Object byte[] 0 }
  $hdr = "HTTP/1.1 $statusCode $statusText`r`n"
  if ($contentType) { $hdr += "Content-Type: $contentType`r`n" }
  $hdr += "Content-Length: $($bodyBytes.Length)`r`n"
  $hdr += "X-Content-Type-Options: nosniff`r`n"
  $hdr += "X-Frame-Options: DENY`r`n"
  $hdr += "Cache-Control: no-store`r`n"
  $hdr += "Connection: close`r`n`r`n"
  $hdrBytes = [Text.Encoding]::ASCII.GetBytes($hdr)
  $stream.Write($hdrBytes, 0, $hdrBytes.Length)
  if ($bodyBytes.Length -gt 0) { $stream.Write($bodyBytes, 0, $bodyBytes.Length) }
  $stream.Flush()
}

$signalName="Local\Crewfloor.Open.$([Security.Principal.WindowsIdentity]::GetCurrent().User.Value).$Port"
$listener = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback, $Port)
try {
  $listener.Start()
} catch {
  Write-Log "TcpListener start failed on $url : $($_.Exception.Message)"
  if (!$NoBrowser -and !$PrintLink) {
    try {
      $existing=[Threading.EventWaitHandle]::OpenExisting($signalName)
      [void]$existing.Set()
      $existing.Dispose()
      exit 0
    } catch {}
  }
  exit 1
}

$pairings=@{}
$clients=New-Object Collections.ArrayList
$openSignal=[Threading.EventWaitHandle]::new($false,[Threading.EventResetMode]::AutoReset,$signalName)
if ($Tray) {
  try { . (Join-Path $PSScriptRoot 'tray.ps1') }
  catch { Write-Log "Tray unavailable: $($_.Exception.Message)"; $trayIcon=$null }
}
if ($PrintLink) { Open-OfficePage -PrintOnly }
elseif (!$NoBrowser) { Open-OfficePage }
Write-Host "Crewfloor v$version is open at $url"
$nextLaunchCheck = [DateTime]::MinValue
$readinessUntil = [DateTime]::MinValue

try {
  while ($true) {
    Update-OfficeDiffs
    if ($launches.Count -and [DateTime]::UtcNow -ge $nextLaunchCheck) {
      Update-Launches @()
      $nextLaunchCheck = [DateTime]::UtcNow.AddSeconds(3)
    }
    try { Step-Bridge } catch { Write-Log "Bridge: $($_.Exception.Message)" }
    if ($workflow.watched.Count -and [DateTime]::UtcNow -ge $nextObservation) {
      try { Observe-OfficeTurns @(Get-Agents) } catch { $nextObservation=[DateTime]::UtcNow.AddSeconds(15); Write-Log "Observation: $($_.Exception.Message)" }
    }
    if ($verifyDue.Count) { Invoke-DueChecks }
    if ($trayIcon) {
      try { Update-OfficeTray } catch { Write-Log "Tray: $($_.Exception.Message)" }
      if ($trayState.quit) { break }
    }
    if ($openSignal -and $openSignal.WaitOne(0)) { Open-OfficePage }
    foreach ($code in @($pairings.Keys)) {
      if ($pairings[$code] -lt [DateTime]::UtcNow) { $pairings.Remove($code) }
    }
    if ($listener.Pending()) {
      $incoming=$listener.AcceptTcpClient()
      if ($clients.Count -ge 32) { $incoming.Close() }
      else {
        $incoming.SendTimeout=1000
        [void]$clients.Add(@{client=$incoming;buffer=[IO.MemoryStream]::new();until=[DateTime]::UtcNow.AddSeconds(5)})
      }
    }
    $req=$null
    foreach ($pending in @($clients)) {
      try {
        if ([DateTime]::UtcNow -ge $pending.until) { throw 'Timed out' }
        $req=Read-OfficeClient $pending
        if (!$req) { continue }
        $client=$pending.client
        $pending.buffer.Dispose()
        $clients.Remove($pending)
        break
      } catch {
        $pending.client.Close()
        $pending.buffer.Dispose()
        $clients.Remove($pending)
      }
    }
    if (!$req) {
      if ($clients.Count) { Start-Sleep -Milliseconds 10 } else { Start-Sleep -Milliseconds 60 }
      continue
    }
    $stream=$null
    try {
      $stream=$client.GetStream()
      $path = $req.path
      $status = 200
      $statusText = 'OK'
      $type = 'application/json; charset=utf-8'
      $body = ''

      if ($req.headers['host'] -notin "127.0.0.1:$Port","localhost:$Port") {
        $status = 403; $statusText = 'Forbidden'; $body = '{}'
      } elseif ($req.method -eq 'GET' -and $path.StartsWith('/') -and $path.Substring(1) -cin $officeAssets) {
        $type = if ($path.EndsWith('.css')) { 'text/css; charset=utf-8' } else { 'text/javascript; charset=utf-8' }
        $body = [IO.File]::ReadAllText((Join-Path $officeRoot $path.Substring(1)), [Text.Encoding]::UTF8)
      } elseif ($path -eq '/favicon.ico') {
        $status = 204; $statusText = 'No Content'; $type = $null
      } elseif ($path -eq '/health') {
        $lastHook = $null
        $lhFile = Join-Path $state 'last-hook'
        if (Test-Path $lhFile) { $lastHook = ([IO.File]::ReadAllText($lhFile)).Trim() }
        $body = ConvertTo-Json @{
          ok = $true
          version = $version
          uptimeSec = [int]([DateTime]::UtcNow - $startedAt).TotalSeconds
          claudeCli = [bool](Find-Cli 'claude')
          codexCli = [bool](Find-Cli 'codex')
          lastHook = $lastHook
        } -Compress
      } elseif ($path -eq '/connect') {
        $code=$req.headers['x-office-pair']
        if ($req.method -eq 'POST' -and $code -and $pairings[$code] -gt [DateTime]::UtcNow) {
          $pairings.Remove($code)
          $body=ConvertTo-Json @{token=$token} -Compress
        } else { $status=403; $statusText='Forbidden'; $body='{}' }
      } elseif ($path -eq '/state' -and $req.headers['x-office-token'] -cne $token) {
        $status = 403; $statusText = 'Forbidden'; $body = '{}'
      } elseif ($path -eq '/state') {
        [IO.File]::WriteAllText((Join-Path $state 'office-open'), '', $utf8NoBom)
        Ingest-AutoLog
        $agents = @(Get-Agents)
        Observe-OfficeTurns $agents
        Update-Launches $agents
        # Searching for a CLI that is not installed is slow, and the page asks every two seconds.
        if ([DateTime]::UtcNow -ge $readinessUntil) {
          $readiness = @{ claude = Get-CliReadiness 'claude'; codex = Get-CliReadiness 'codex' }
          $readinessUntil = [DateTime]::UtcNow.AddSeconds(15)
        }
        $lastHook = $null
        $lhFile = Join-Path $state 'last-hook'
        if (Test-Path $lhFile) { $lastHook = ([IO.File]::ReadAllText($lhFile)).Trim() }
        $body = ConvertTo-Json @{
          version = $version
          agents = $agents
          workflow = $workflow
          coverage = @($coverage.Values)
          launches = @($launches | ForEach-Object { $_.view })
          tray = [bool]$trayIcon
          presence = @{mode=$desktopMode;internal=$internalCount}
          integration = Get-OfficeIntegration
          localFolders = @(Get-LocalFolders)
          projects = @($meta.projects | Sort-Object { $_.lastSeen } -Descending)
          activity = @($activity.ToArray())
          rules = @($rules)
          clis = @{
            claude = ($readiness.claude.status -eq 'found')
            codex = ($readiness.codex.status -eq 'found')
          }
          cliStatus = @{ claude = $readiness.claude.status; codex = $readiness.codex.status }
          readiness = $readiness
          openCode = (Test-OpenCode)
          lastHook = $lastHook
        } -Depth 7 -Compress
      } elseif ($path -eq '/cmd') {
        # Orders need the secret that only this page holds, so other websites cannot send them.
        $tokHeader = $req.headers['x-office-token']
        if ($req.method -eq 'POST' -and $tokHeader -ceq $token) {
          $q = $req.body | ConvertFrom-Json -ErrorAction Stop
          $res = Act $q
          if ($res -is [hashtable]) {
            $body = ConvertTo-Json $res -Depth 5 -Compress
          } else {
            $body = ConvertTo-Json @{ message = "$res" } -Compress
          }
        } else {
          $status = 403; $statusText = 'Forbidden'; $body = '{}'
        }
      } elseif ($path -in '/','/index.html' -and $req.method -eq 'GET') {
        $type = 'text/html; charset=utf-8'
        $body = [IO.File]::ReadAllText($page, [Text.Encoding]::UTF8)
      } else {
        $status=404; $statusText='Not Found'; $body='{}'
      }

      Send-HttpResponse $stream $status $statusText $type $body
    } catch {
      Write-Log "Request error: $($_.Exception.Message)"
      if ($stream) {
        try { Send-HttpResponse $stream 500 'Internal Server Error' 'application/json' '{"message":"Crewfloor request failed. Check the local server log."}' } catch {}
      }
    } finally {
      if ($client) {
        try { $client.Close() } catch {}
      }
    }
  }
} finally {
  Close-OfficeDiffs
  try { $listener.Stop() } catch {}
  if ($openSignal) { $openSignal.Dispose() }
  foreach ($pending in $clients) { $pending.client.Close(); $pending.buffer.Dispose() }
  if ($trayIcon) {
    $trayIcon.Visible = $false
    $trayIcon.Dispose()
    $trayMenu.Dispose()
    if ($trayState.restart) {
      $argsLine = '-NoProfile -ExecutionPolicy Bypass -File "' + $PSCommandPath + '" -Tray -NoBrowser -Port ' + $Port
      Start-Process powershell.exe -ArgumentList $argsLine -WindowStyle Hidden
    }
  }
}
