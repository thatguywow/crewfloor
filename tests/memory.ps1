# Windows PowerShell 5.1 bridge. Exercise the real Act handler in a disposable profile.
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$testHome=Join-Path ([IO.Path]::GetTempPath()) "Crewfloor notes $([guid]::NewGuid().ToString('N'))"
$null=New-Item $testHome -ItemType Directory
try {
  $code=[IO.File]::ReadAllText((Join-Path $root 'office.ps1'))
  $code=$code.Substring(0,$code.IndexOf('$listener = New-Object'))
  $code=$code.Replace('Join-Path $HOME ', 'Join-Path $testHome ').Replace('Join-Path $PSScriptRoot ', 'Join-Path $root ')
  . ([scriptblock]::Create($code))
  $ErrorActionPreference='Stop'
  if ($state -ne (Join-Path $testHome '.agent-office')) { throw 'Fixture not isolated' }
  $project=Join-Path $testHome 'work with spaces'
  $other=Join-Path $testHome 'another worktree'
  $meta.projects=@(@{cwd=$project},@{cwd=$other})
  function Send-MemoryCommand($fields) {
    $request=@{action='memory';cwd=$project}+$fields
    $payload=ConvertTo-Json $request -Compress
    $response=Act ($payload | ConvertFrom-Json)
    if ($response -isnot [hashtable]) { throw 'Unstructured Act response' }
    return (ConvertTo-Json $response -Compress -Depth 5 | ConvertFrom-Json)
  }
  $list=Send-MemoryCommand @{op='list'}
  if (!$list.ok -or $list.notes.Count -ne 0) {throw "Unexpected list: $($list.message)"}
  $blocked=Act @{action='memory';op='list';cwd=(Join-Path $testHome 'unknown')}
  if ($blocked.ok -or (Test-Path "$state\memory.sqlite")) {throw 'Bad project or unsolicited write'}
  foreach ($src in 'claude','codex') {
    $body="Fixture $src $([char]0x03a9) $([char]0x65e5)$([char]10)Second line"
    $put=Send-MemoryCommand @{op='save';kind='Checkpoint';source=$src;title='Fixture';body=$body;days=30;dir=$other}
    if (!$put.ok) {throw "Save failed: $($put.message)"}
    $list=Send-MemoryCommand @{op='list'}
    if ($list.notes.Count -ne 1 -or $list.notes[0].body -or $list.notes[0].source -ne $src) {throw 'Expected one title without contents'}
    $item=Send-MemoryCommand @{op='read';id=$put.id}
    if (!$item.ok -or $item.note.body -cne $body) {throw 'Unicode round trip failed'}
    if ((Act @{action='memory';op='read';cwd=$other;id=$put.id}).ok) {throw 'Note reached another project'}
    $candidate=@{cwd=$project;project='test';source=$src;task='CURRENT_TASK';id='fixture';log=@();edits=@()}
    $review=New-ReviewPrompt $candidate 'fresh' '' 'codex'
    if ($review.Contains($body) -or $review.Contains('CURRENT_TASK')) {throw 'Fresh review received context'}
    if ((ConvertTo-Json $workflow -Depth 5) -match 'Second line') {throw 'Memory leaked into workflow'}
    if (!(Send-MemoryCommand @{op='delete';id=$put.id;revision=$item.note.revision}).ok) {throw 'Delete failed'}
    if ((Send-MemoryCommand @{op='read';id=$put.id}).ok) {throw 'Deleted note available'}
  }
  if (!(Test-Path "$state\memory.sqlite") -or (Test-Path "$other\memory.sqlite")) {throw 'Wrong store location'}
  Write-Host 'Passed memory command routing, isolated note storage, UTF-8 round trip and fresh review checks.'
} finally {
  if ((Split-Path $testHome -Leaf) -match '^Crewfloor notes [a-f0-9]{32}$' -and (Resolve-Path -LiteralPath $testHome).Path -eq $testHome) {
    Remove-Item -LiteralPath $testHome -Recurse -Force -ErrorAction Continue # Never hides why the suite stopped.
  }
}
