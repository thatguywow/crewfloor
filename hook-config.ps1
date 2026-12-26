# Recognize the command Crewfloor installs, not arbitrary scripts mentioning its name.
function Test-OfficeHook($hook,$root) {
  if ($hook.type -ne 'command' -or $hook.args) { return $false }
  $line=([string]$hook.command).Trim().Replace('\','/')
  if ($line -notmatch '^powershell(?:\.exe)?\s+-NoProfile\s+-ExecutionPolicy\s+Bypass\s+-File\s+"([^"]+/hook\.ps1)"$') { return $false }
  $file=$matches[1]
  if ($root -and $file -eq (Join-Path $root 'hook.ps1').Replace('\','/')) { return $true }
  return $file -match '/(?:Agent[-_ ]?Office(?: Project)?|Crewfloor(?:-main)?)/hook\.ps1$'
}
