# Runs on Claude Code and Codex hook events and carries your orders from Crewfloor.
param([ValidatePattern('^[0-9a-f]{32}$')][string]$Probe)
$ErrorActionPreference = 'SilentlyContinue'
$rawIn = (New-Object IO.StreamReader([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)).ReadToEnd().TrimStart([char]0xFEFF)
if (-not $rawIn) { exit 0 }
$j = $rawIn | ConvertFrom-Json
if (-not $j -or -not $j.transcript_path) { exit 0 }

$dir = Join-Path $HOME '.agent-office'
if ($Probe) {
  if ($j.hook_event_name -ne 'PostToolUse' -or $j.transcript_path -ne 'probe.jsonl') { exit 1 }
  $dir=Join-Path ([IO.Path]::GetTempPath()) "AgentOffice-probe-$Probe"
}
[void](New-Item $dir -ItemType Directory -Force)
$utf8NoBom = New-Object Text.UTF8Encoding($false)
$k = Join-Path $dir ([IO.Path]::GetFileNameWithoutExtension($j.transcript_path))
$e = "$($j.hook_event_name)"
$isCodex = ([IO.Path]::GetFileName($j.transcript_path) -like 'rollout-*')
# Claude children may reuse the lead transcript. Only their request-specific
# approval files can be shared. Do not impersonate lead activity or use its pass.
$childEvent = !$isCodex -and ![string]::IsNullOrWhiteSpace([string]$j.agent_id)

# The folder of this session, if the user connected its project. A short list keeps this quick in every other project.
function Get-LinkedFolder {
  $where=if (!$isCodex -and $env:CLAUDE_PROJECT_DIR) { $env:CLAUDE_PROJECT_DIR } else { "$($j.cwd)" }
  $list=Join-Path $dir 'linked.json'
  if ($Probe -or !$where -or ![IO.File]::Exists($list)) { return }
  $key=$where.Replace('/','\').TrimEnd('\')+'\'
  try { $projects=([IO.File]::ReadAllText($list) | ConvertFrom-Json -ErrorAction Stop).projects } catch { return }
  if (@($projects | Where-Object { $_.project -and $key.StartsWith("$($_.project)\",[StringComparison]::OrdinalIgnoreCase) }).Count) { return $where }
}

# In a connected project, note which files were changed, so the other agent can see it. Paths only. Same format as bridge-context.cjs.
function Save-EditedFiles {
  $x=$j.tool_input
  $files=if ($j.tool_name -cin 'Edit','Write','MultiEdit','NotebookEdit') { $x.file_path; $x.notebook_path }
    elseif ($j.tool_name -ceq 'apply_patch') {
      [regex]::Matches((@($x.command)+@($x.patch)+@($x.input) -join "`n"),'(?m)^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)\r?$') | ForEach-Object { $_.Groups[1].Value.Trim() }
    }
  $files=@($files | Where-Object { $_ -is [string] -and $_ } | Select-Object -Unique -First 50)
  if (!$files.Count -or !(Get-LinkedFolder)) { return }
  $at=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $role=if ($isCodex) { 'codex' } else { 'claude' }
  $lines=foreach ($file in $files) {
    try { ConvertTo-Json @{at=$at;role=$role;file=[IO.Path]::GetFullPath([IO.Path]::Combine("$($j.cwd)",$file))} -Compress } catch {}
  }
  if (!$lines) { return }
  $text=(@($lines) -join "`n")+"`n"
  if ((New-Object IO.FileInfo "$k.edits").Length -gt 262144) { [IO.File]::WriteAllText("$k.edits",$text,$utf8NoBom) }
  else { [IO.File]::AppendAllText("$k.edits",$text,$utf8NoBom) }
}
if ($e -eq 'PostToolUse') { try { Save-EditedFiles } catch {} } # Work by helpers counts too.
if ($childEvent -and $e -notin 'PermissionRequest','PreToolUse') { exit 0 }

# Status correlation only. Approval answers always use the distinct random request ID.
function ConvertTo-WaitJson($value) {
  if ($null -eq $value) { return 'null' }
  if ($value -is [array]) {
    $items=foreach ($item in $value) { ConvertTo-WaitJson $item }
    return '['+($items -join ',')+']'
  }
  if ($value -is [pscustomobject]) {
    [string[]]$names=@($value.PSObject.Properties | ForEach-Object { $_.Name })
    [array]::Sort($names,[StringComparer]::Ordinal)
    $pairs=foreach ($name in $names) {
      (ConvertTo-Json -InputObject $name -Compress)+':'+(ConvertTo-WaitJson $value.$name)
    }
    return '{'+($pairs -join ',')+'}'
  }
  return ConvertTo-Json -InputObject $value -Compress
}

function Get-WaitFingerprint($eventData) {
  # Claude's PermissionRequest can lack the tool_use_id that appears later.
  # Sort object keys, retain array order, and keep the original input off disk.
  $json=(ConvertTo-WaitJson $eventData.tool_name)+':'+(ConvertTo-WaitJson $eventData.tool_input)
  $sha=[Security.Cryptography.SHA256]::Create()
  try { return 'sha256:'+([BitConverter]::ToString($sha.ComputeHash($utf8NoBom.GetBytes($json)))).Replace('-','') }
  finally { $sha.Dispose() }
}

function Say($o) {
  $b = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $o -Depth 6 -Compress))
  $s = [Console]::OpenStandardOutput()
  $s.Write($b, 0, $b.Length)
  $s.Flush()
}
function Take($f) {
  if (Test-Path $f) {
    $t = [IO.File]::ReadAllText($f, [Text.Encoding]::UTF8)
    Remove-Item $f -Force
    return $t.Trim()
  }
  return $null
}

# Atomically claim this batch. New messages go into a new queue file.
function Receive-OfficeMessage([switch]$Notice) {
  if ($Notice -and $Probe) { return }
  if ($Probe) { return Take "$k.msg" }
  $path=if ($Notice) { "$k.notice" } else { "$k.msg" }
  if (![IO.File]::Exists($path)) { return }
  $message=$null
  $batch="$k.$([guid]::NewGuid().ToString('N')).reading"
  try { [IO.File]::Move($path,$batch) } catch { return }
  try {
    $sent=[IO.File]::GetLastWriteTimeUtc($batch)
    if ($Notice) {
      # Automatic hints have no user delivery receipt and never extend a turn.
      if ($sent -gt [DateTime]::UtcNow.AddMinutes(-5)) { return [IO.File]::ReadAllText($batch,[Text.Encoding]::UTF8).Trim() }
      return
    }
    $outcome='Expired'
    if ($sent -gt [DateTime]::UtcNow.AddMinutes(-30)) {
      $message=[IO.File]::ReadAllText($batch,[Text.Encoding]::UTF8).Trim()
      if ($message) { $outcome='Picked up' }
    }
    $receipt=@{state=$outcome;event=$e;at=[DateTime]::UtcNow.ToString('o')}
    [IO.File]::WriteAllText("$k.receipt",($receipt | ConvertTo-Json -Compress),$utf8NoBom)
    if ($message) { return $message }
  } finally { [IO.File]::Delete($batch) }
}

function Get-SessionPass($command) {
  $passFile = "$k.pass"
  if (!(Test-Path -LiteralPath $passFile)) { return }
  try {
    $pass = [IO.File]::ReadAllText($passFile) | ConvertFrom-Json -ErrorAction Stop
    if ($pass.session -ceq $j.transcript_path -and $pass.cwd -ceq $j.cwd -and
        [DateTimeOffset]::Parse($pass.until) -gt [DateTimeOffset]::UtcNow -and
        $pass.commands -ccontains $command) {
      return @{command="Session / $command"}
    }
  } catch {}
}

function Test-AutoRule($toolName, $x) {
  # Only an exact Bash command in an explicitly trusted folder can match.
  if ($toolName -cne 'Bash' -or $x.command -isnot [string] -or -not $j.cwd) { return }
  if (@('git status','git diff --stat','git log -1 --oneline') -cnotcontains $x.command) { return }
  foreach ($field in $x.PSObject.Properties.Name) {
    if (@('command','description','timeout') -cnotcontains $field) { return }
  }
  $sessionRule = if (!$childEvent) { Get-SessionPass $x.command }
  if ($sessionRule) { return $sessionRule }
  $rulesFile = Join-Path $dir 'rules.json'
  if (-not (Test-Path -LiteralPath $rulesFile)) { return }
  try {
    $rules = [IO.File]::ReadAllText($rulesFile) | ConvertFrom-Json -ErrorAction Stop
    foreach ($r in @($rules)) {
      if ($r.enabled -is [bool] -and $r.enabled -and $r.command -ceq $x.command -and $r.cwd -ceq $j.cwd) { return $r }
    }
  } catch {}
}

# In a connected project, a prompt or the end of a turn can lead straight to the other agent's work. See bridge-turn.cjs.
function Get-BridgeNotice($step) {
  if ($env:CREWFLOOR_RUN -or $j.agent_id) { return }
  $where=Get-LinkedFolder
  $script=Join-Path $PSScriptRoot 'bridge-turn.cjs'
  $node=(Get-Command node -CommandType Application | Select-Object -First 1).Source
  if (!$where -or !$node -or ![IO.File]::Exists($script)) { return }
  $proc=New-Object Diagnostics.Process
  try {
    $start=$proc.StartInfo
    $start.FileName=$node
    $start.Arguments="--no-warnings `"$script`" $step"
    $start.UseShellExecute=$false
    $start.CreateNoWindow=$start.RedirectStandardInput=$start.RedirectStandardOutput=$start.RedirectStandardError=$true
    $start.StandardOutputEncoding=$utf8NoBom
    [void]$proc.Start()
    $text=$proc.StandardOutput.ReadToEndAsync()
    $null=$proc.StandardError.ReadToEndAsync()
    $bytes=$utf8NoBom.GetBytes((ConvertTo-Json @{dir=$dir;role=$(if ($isCodex) { 'codex' } else { 'claude' });cwd=$where;transcript="$($j.transcript_path)";active=($j.stop_hook_active -eq $true);auto=$autoPrompt} -Compress))
    $proc.StandardInput.BaseStream.Write($bytes,0,$bytes.Length)
    $proc.StandardInput.Close()
    # The provider allows this hook 10 seconds in total. A slow answer must not hold up the user.
    if (!$proc.WaitForExit($(if ($step -eq 'stop') { 5000 } else { 3000 }))) { $proc.Kill(); return }
    $answer=$text.Result | ConvertFrom-Json
    return "$($answer.reason)$($answer.context)"
  } catch {} finally { $proc.Dispose() }
}

# A notice that wakes an idle session arrives as a prompt. It must not undo what the user decided.
# Claude Code wraps the notice in its own notification. Codex passes it on as it is.
$autoPrompt = "$($j.prompt)" -cmatch '^(?:<task-notification>[\s\S]{0,400}?)?\[Automatic Crewfloor notice, not typed by the user\.\]'

# Heartbeat marker for this agent session + global last-hook timestamp
if (!$childEvent) {
  if (!$Probe) { [IO.File]::WriteAllText("$k.event", $e, $utf8NoBom) }
  [IO.File]::WriteAllText("$k.hooked", '2.2', $utf8NoBom)
  if ($e -in 'Stop','UserPromptSubmit','Interrupt') { Remove-Item -LiteralPath "$k.pass" -Force }
  [IO.File]::WriteAllText((Join-Path $dir 'last-hook'), [DateTime]::UtcNow.ToString('o'), $utf8NoBom)
}

if ($e -eq 'PermissionRequest') {
  $toolName = if ($j.tool_name) { "$($j.tool_name)" } else { 'Tool' }
  $x = $j.tool_input
  $cmdText = if ($x -and $x.command) {
    if ($x.command -is [array]) { $x.command -join ' ' } else { "$($x.command)" }
  } elseif ($x -and $x.file_path) {
    "$($x.file_path)"
  } elseif ($x) {
    ($x | ConvertTo-Json -Depth 4 -Compress)
  } else {
    ''
  }

  # Auto-triage safe approval rules before interrupting the user
  $matched = Test-AutoRule $toolName $x
  if ($matched) {
    $logLine = "$([DateTime]::UtcNow.ToString('o'))|$([IO.Path]::GetFileNameWithoutExtension($j.transcript_path))|$($matched.command)|${toolName}: $($cmdText -replace '[\r\n|]+',' ')`r`n"
    [IO.File]::AppendAllText((Join-Path $dir 'auto-approved.log'), $logLine, $utf8NoBom)
    Say @{ hookSpecificOutput = @{ hookEventName = $e; decision = @{ behavior = 'allow' } } }
    exit 0
  }

  $requestId = [guid]::NewGuid().ToString('N')
  if (!$childEvent) {
    # Keep line one compatible with earlier dashboards. Never persist command text here.
    $waitLabel=($toolName -replace '[\r\n]','')
    if ($j.tool_use_id -cmatch '^[a-zA-Z0-9_-]{1,128}$') { $waitLabel+="`n$($j.tool_use_id)" }
    elseif (!$isCodex) { $waitLabel+="`n$(Get-WaitFingerprint $j)" }
    if (!$isCodex) { $waitLabel+="`n$requestId" }
    [IO.File]::WriteAllText("$k.wait", $waitLabel, $utf8NoBom)
  }
  $beat = Join-Path $dir 'office-open'
  # Only hold the request while the office page is open, for up to 90 seconds.
  if ((Test-Path $beat) -and ([DateTime]::UtcNow - [IO.File]::GetLastWriteTimeUtc($beat)).TotalSeconds -lt 10) {
    $askFile = "$k.$requestId.ask"
    $answerFile = "$k.$requestId.answer"
    $askObj = @{
      requestId = $requestId
      child = $childEvent
      tool = $toolName
      text = if ($toolName -eq 'apply_patch' -and $x.command -is [string]) { 'apply_patch' } else { "${toolName}: $cmdText" }
      file = if ($x -and $x.file_path) { "$($x.file_path)" } else { '' }
      oldStr = if ($x -and $x.old_string) { "$($x.old_string)" } else { '' }
      newStr = if ($x -and $x.new_string) { "$($x.new_string)" } else { '' }
      content = if ($x -and $x.content) { "$($x.content)" } else { '' }
      patch = if ($toolName -eq 'apply_patch' -and $x.command -is [string]) { "$($x.command)" } elseif ($x -and $x.patch) { "$($x.patch)" } else { '' }
      ts = [DateTime]::UtcNow.ToString('o')
    }
    foreach ($key in 'content','oldStr','newStr','patch','text') {
      if ($askObj[$key].Length -gt 16000) {
        $askObj[$key] = $askObj[$key].Substring(0,16000)
        $askObj.truncated = $true
      }
    }
    [IO.File]::WriteAllText($askFile, (ConvertTo-Json $askObj -Depth 4 -Compress), $utf8NoBom)
    $ansRaw = $null
    for ($i = 0; $i -lt 180 -and -not $ansRaw; $i++) {
      $ansRaw = Take $answerFile
      if (($i % 6) -eq 0 -and ([DateTime]::UtcNow - [IO.File]::GetLastWriteTimeUtc($beat)).TotalSeconds -gt 12) { break }
      if (-not $ansRaw) { Start-Sleep -Milliseconds 500 }
    }
    Remove-Item -LiteralPath $askFile -Force
    if ($ansRaw) {
      $behavior = $null
      $reason = 'Denied from Crewfloor'
      try {
        $parsed = $ansRaw | ConvertFrom-Json -ErrorAction Stop
        $behavior = "$($parsed.behavior)"
        if ($parsed.message) { $reason = "$($parsed.message)" }
      } catch { $behavior = $null }
      if ($behavior -eq 'allow' -or $behavior -eq 'deny') {
        if (!$childEvent -and ($isCodex -or [IO.File]::ReadAllText("$k.wait") -ceq $waitLabel)) {
          Remove-Item -LiteralPath "$k.wait" -Force
        }
        $d = @{ behavior = $behavior }
        if ($behavior -eq 'deny') { $d.message = $reason }
        Say @{ hookSpecificOutput = @{ hookEventName = $e; decision = $d } }
      }
    }
  }
  exit 0
}

if (!$childEvent -and (Test-Path -LiteralPath "$k.wait")) {
  # A different tool can finish while the CLI still awaits a decision.
  $waiting=[IO.File]::ReadAllLines("$k.wait")
  $resolved=$isCodex -or $e -in 'Stop','Interrupt','UserPromptSubmit'
  if (!$resolved -and $e -like 'PostToolUse*') {
    if ($waiting.Length -eq 1) { $resolved=$waiting[0] -ceq $j.tool_name } # Pre-upgrade marker
    elseif ($waiting[1] -clike 'sha256:*') { $resolved=$waiting[1] -ceq (Get-WaitFingerprint $j) }
    else { $resolved=$waiting[1] -and $waiting[1] -ceq $j.tool_use_id }
  }
  if ($resolved) { Remove-Item -LiteralPath "$k.wait" -Force }
}

if ($e -eq 'UserPromptSubmit') {
  if (!$autoPrompt) { Remove-Item "$k.fire" -Force }
  $context = Get-BridgeNotice 'prompt'
  if ($context) { Say @{ hookSpecificOutput = @{ hookEventName = $e; additionalContext = $context } } }
} elseif ($e -eq 'PreToolUse' -and (Test-Path "$k.fire")) {
  $why = 'The user dismissed this agent from Crewfloor. Stop now and do not call more tools.'
  if ($isCodex) {
    Say @{ hookSpecificOutput = @{ hookEventName = $e; permissionDecision = 'deny'; permissionDecisionReason = $why } }
  } else {
    Say @{ continue = $false; stopReason = $why
      hookSpecificOutput = @{ hookEventName = $e; permissionDecision = 'deny'; permissionDecisionReason = $why } }
  }
} elseif ($e -eq 'Interrupt') {
  [IO.File]::Delete("$k.notice")
} elseif ($e -eq 'Stop') {
  [IO.File]::Delete("$k.notice")
  $m = $null
  if (Test-Path "$k.fire") {
    Remove-Item "$k.fire", "$k.msg" -Force
  } else {
    $m = Receive-OfficeMessage
    if (!$m) { $m = Get-BridgeNotice 'stop' }
  }
  if ($m) {
    # Returning a queued message asks the provider to continue the turn.
    [IO.File]::WriteAllText("$k.event", 'Stop:continue', $utf8NoBom)
    Say @{ decision = 'block'; reason = $m }
  } else {
    Say @{}
  }
} elseif ($e -like 'PostToolUse*') {
  $m = Receive-OfficeMessage
  $notice = Receive-OfficeMessage -Notice
  if ($m -or $notice) {
    $context=@(
      if ($notice) { $notice }
      if ($m) { "The user sent this from their Crewfloor dashboard: $m" }
    ) -join "`n`n"
    Say @{ hookSpecificOutput = @{ hookEventName = $e; additionalContext = $context } }
  }
}
exit 0
