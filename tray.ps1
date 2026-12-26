# Optional notification-area controls, on the same thread as the local listener.
Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
Add-Type -AssemblyName System.Drawing -ErrorAction Stop
$trayMenu = New-Object Windows.Forms.ContextMenuStrip
$trayIcon = New-Object Windows.Forms.NotifyIcon
$trayState = @{count=-1;next=[DateTime]::MinValue;quit=$false;restart=$false}
$trayIcon.ContextMenuStrip = $trayMenu
$trayIcon.Text = 'Agent Office'
$trayIcon.Icon = [Drawing.SystemIcons]::Application
$trayIcon.Add_DoubleClick({ Start-Process $url })
$trayMenu.Items.Add('Open Agent Office').Add_Click({ Start-Process $url })
$trayMenu.Items.Add('Restart office').Add_Click({ $trayState.restart=$true; $trayState.quit=$true })
$trayMenu.Items.Add('Quit office').Add_Click({ $trayState.quit=$true })
$trayIcon.Visible = $true

function New-OfficeIcon($count) {
  $bitmap = New-Object Drawing.Bitmap 32,32
  $g = [Drawing.Graphics]::FromImage($bitmap)
  $font = New-Object Drawing.Font 'Segoe UI',15,([Drawing.FontStyle]::Bold),([Drawing.GraphicsUnit]::Pixel)
  $format = New-Object Drawing.StringFormat
  $format.Alignment = $format.LineAlignment = 'Center'
  $png = New-Object IO.MemoryStream
  $ico = New-Object IO.MemoryStream
  $w = New-Object IO.BinaryWriter $ico
  try {
    $g.SmoothingMode = 'AntiAlias'
    $g.FillEllipse([Drawing.Brushes]::MidnightBlue,0,0,32,32)
    if ($count) {
      $g.FillEllipse([Drawing.Brushes]::Crimson,1,1,30,30)
      $label = if ($count -gt 99) { '99' } else { "$count" }
      $g.DrawString($label,$font,[Drawing.Brushes]::White,16,16,$format)
    } else {
      foreach ($x in 7,17) { foreach ($y in 7,17) { $g.FillRectangle([Drawing.Brushes]::Turquoise,$x,$y,8,8) } }
    }
    # Single PNG-backed ICO. Cloning detaches it from the temporary stream.
    $bitmap.Save($png,[Drawing.Imaging.ImageFormat]::Png)
    $w.Write([byte[]]@(0,0,1,0,1,0,32,32,0,0,1,0,32,0))
    $w.Write([int]$png.Length)
    $w.Write([int]22)
    $w.Write($png.ToArray())
    $ico.Position=0
    $icon = New-Object Drawing.Icon $ico
    try { return $icon.Clone() } finally { $icon.Dispose() }
  } finally {
    $w.Dispose(); $ico.Dispose(); $png.Dispose(); $format.Dispose(); $font.Dispose(); $g.Dispose(); $bitmap.Dispose()
  }
}

function Update-OfficeTray {
  [Windows.Forms.Application]::DoEvents()
  $now = [DateTime]::UtcNow
  if ($now -lt $trayState.next) { return }
  $trayState.next=$now.AddSeconds(2)
  [IO.File]::WriteAllText((Join-Path $state 'office-open'),'', $utf8NoBom)
  $asks = @(Get-ChildItem -LiteralPath $state -File -Filter '*.ask' | Where-Object {
    $_.Name -match '\.[a-f0-9]{32}\.ask$' -and ($now-$_.LastWriteTimeUtc).TotalSeconds -lt 90
  } | Sort-Object LastWriteTimeUtc)
  if ($asks.Count -ne $trayState.count) {
    $new = New-OfficeIcon $asks.Count
    $old = $trayIcon.Icon
    $trayIcon.Icon = $new
    if ($trayState.count -ge 0) { $old.Dispose() }
    $trayState.count=$asks.Count
  }
  $trayIcon.Text = if ($asks.Count) {
    "Agent Office - $($asks.Count) waiting, oldest $([int]($now-$asks[0].LastWriteTimeUtc).TotalSeconds)s"
  } else { 'Agent Office - no pending approvals' }
}
