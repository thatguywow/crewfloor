$ErrorActionPreference='Stop'
$worker=Join-Path (Split-Path $PSScriptRoot) 'local-checks.ps1'
. $worker
function Assert-Verification($ok,$message) { if (!$ok) { throw $message } }

$folder=Join-Path ([IO.Path]::GetTempPath()) "Office verification $([guid]::NewGuid())"
$project=Join-Path $folder 'project'
$manifest=Join-Path $folder 'paths.json'
$source='src\example [1].ps1'
$fixtures=@('unrelated.ps1','secret.ps1','app.js',$source,'invalid.json','image.png')
[void][IO.Directory]::CreateDirectory("$project\src")
try {
  [IO.File]::WriteAllText("$folder\outside.ps1",'function Broken {')
  [IO.File]::WriteAllText("$project\unrelated.ps1",'function Broken {')
  [IO.File]::WriteAllText("$project\secret.ps1",'function Broken {')
  $start=Get-OfficeInventory $project
  $fallback=Get-ChangePlan $null $start
  Assert-Verification ($fallback.fallback -and ($fallback.roles -join ',') -eq 'Scout,Lint') 'Missing baseline fallback'
  Assert-Verification (!(Get-ChangePlan $start $start).roles.Count) 'Unchanged snapshot scheduled work'
  [IO.File]::WriteAllText("$project\app.js",'<<<<<<< conflict')
  $one=Get-OfficeInventory $project
  $js=Get-ChangePlan $start $one
  Assert-Verification (($js.roles -join ',') -eq 'Scout' -and !$js.paths.Lint.Count) 'Wrong JS scope'
  [IO.File]::WriteAllText("$project\$source",'throw "Never execute project code"')
  [IO.File]::WriteAllText("$project\invalid.json",'{')
  [IO.File]::WriteAllText("$project\image.png",'fake')
  $end=Get-OfficeInventory $project
  $plan=Get-ChangePlan $start $end
  Assert-Verification ($plan.paths.Scout.Count -eq 3 -and $plan.paths.Lint.Count -eq 2) 'Wrong change scope'
  Assert-Verification ($plan.unsupported.Count -eq 1 -and $plan.unsupported[0] -eq 'image.png') 'Unsupported file missed'
  $reverse=Get-ChangePlan $end $start
  Assert-Verification ($reverse.removed.Count -eq 4 -and !$reverse.roles.Count) 'Removed files scheduled'
  $limited=Get-ChangePlan $end @{files=$end.files;unsupported=$end.unsupported;limited=$true;commit='new'}
  Assert-Verification ($limited.limited -and $limited.headChanged -and !$limited.roles.Count) 'Missing revision or coverage flag'

  [IO.File]::WriteAllText($manifest,(ConvertTo-Json -InputObject $js.paths.Scout -Compress))
  Push-Location $project
  try {
    $result=& "$PSHOME\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File $worker -Role Scout -PathsFile $manifest | ConvertFrom-Json
    Assert-Verification ($LASTEXITCODE -eq 0 -and $result.checked -eq 1 -and $result.issues -eq 1) 'Child missed conflict'
  } finally { Pop-Location }
  $paths=@($source,$source,'missing.ps1','app.js','secret.ps1','..\outside.ps1',"$folder\outside.ps1")
  [IO.File]::WriteAllText($manifest,(ConvertTo-Json -InputObject $paths -Compress))
  $lint=Invoke-SourceCheck $project 'Lint' $manifest
  Assert-Verification ($lint.limited -and $lint.checked -eq 1 -and $lint.skipped -eq 5 -and !$lint.issues) 'Out-of-scope read or duplicate work'
  [IO.File]::WriteAllText($manifest,'["invalid.json"]')
  $bad=Invoke-SourceCheck $project 'Lint' $manifest
  Assert-Verification ($bad.checked -eq 1 -and $bad.issues -eq 1) 'Invalid JSON missed'
  [IO.File]::WriteAllText($manifest,'[]')
  Assert-Verification (!(Invoke-SourceCheck $project 'Lint' $manifest).checked) 'Empty manifest expanded scope'
  [IO.File]::WriteAllText($manifest,'"unrelated.ps1"')
  $rejected=$false
  try { $null=Invoke-SourceCheck $project 'Lint' $manifest } catch { $rejected=$true }
  Assert-Verification $rejected 'Scalar manifest accepted'
  # A Windows junction needs no symlink privilege. Keep the target inside this fixture.
  $outside=Join-Path $folder 'elsewhere'
  $junction=Join-Path $project 'alias'
  [void][IO.Directory]::CreateDirectory($outside)
  try {
    [IO.File]::WriteAllText("$outside\other.ps1",'function Broken {')
    try { $link=New-Item -ItemType Junction -Path $junction -Target $outside }
    catch [ComponentModel.Win32Exception] {
      if ($_.Exception.NativeErrorCode -ne 5) { throw }
      Write-Warning 'Junction creation denied. Skipping junction checks.'
    }
    if ($link) {
      [IO.File]::WriteAllText($manifest,'["alias\\other.ps1"]')
      $result=Invoke-SourceCheck $project 'Lint' $manifest
      Assert-Verification ($result.skipped -eq 1 -and !$result.checked) 'Junction entered through scoped worker'
      $inventory=Get-OfficeInventory $junction
      Assert-Verification ($inventory.limited -and !$inventory.files.Count) 'Junction accepted as project root'
    }
  } finally {
    if ([IO.Directory]::Exists($junction)) { [IO.Directory]::Delete($junction) }
    [IO.File]::Delete("$outside\other.ps1")
    [IO.Directory]::Delete($outside)
  }
  Write-Host 'Passed change planning, scoped workers, path validation and partial coverage.'
} finally {
  foreach ($file in $fixtures) { [IO.File]::Delete("$project\$file") }
  [IO.File]::Delete("$folder\outside.ps1")
  [IO.File]::Delete($manifest)
  [IO.Directory]::Delete("$project\src")
  [IO.Directory]::Delete($project)
  [IO.Directory]::Delete($folder)
}
