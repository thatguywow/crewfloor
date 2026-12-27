# Keep provider turn state, transcript activity and hook availability independent.
$desktopRows=@{}
$desktopMode='Transcript only'
$nextDesktopCheck=[DateTime]::MinValue
$sessionTitles=@{}
$titleRevision=''
$resolvedNames=@{}

function Update-DesktopStatus {
  if ([DateTime]::UtcNow -lt $script:nextDesktopCheck) { return }
  $script:nextDesktopCheck=[DateTime]::UtcNow.AddSeconds(3)
  $script:desktopRows=@{}
  $script:desktopMode='Transcript only'
  $index=Join-Path $codex 'session_index.jsonl'
  if (Test-Path -LiteralPath $index) {
    $revision=[IO.File]::GetLastWriteTimeUtc($index).Ticks
    if ($revision -ne $script:titleRevision) {
      $script:titleRevision=$revision
      $script:sessionTitles=@{}
      foreach ($line in ((Chunk $index 131072 $true) -split "\n")) {
        try {
          $title=$line | ConvertFrom-Json -ErrorAction Stop
          if ($title.id -and $title.thread_name) { $script:sessionTitles[$title.id]=Short $title.thread_name 128 }
        } catch {}
      }
    }
  }
  if (!(Test-Path -LiteralPath (Join-Path $codex 'thread_history_1.sqlite'))) { return }
  $script:desktopMode='Transcript fallback'
  try {
    $node=Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1
    $payload=& $node.Source --no-warnings (Join-Path $officeRoot 'codex-status.cjs') $codex 2>$null
    if ($LASTEXITCODE -ne 0 -or !$payload) { return }
    $data=$payload | ConvertFrom-Json -ErrorAction Stop
    foreach ($row in $data.rows) { $script:desktopRows[$row.file]=$row }
    $script:desktopMode='Desktop turn history'
  } catch {}
}

function Set-TurnStatus($a,$live,$mtime) {
  $a.signal='Transcript'
  if (!$live) { return }
  if ($live.providerName) { $a.providerName=Short $live.providerName 128 }
  if ($live.role) { $a.providerRole=Short $live.role 50 }
  if ($live.at+1200 -lt ([DateTimeOffset]$mtime).ToUnixTimeMilliseconds()) { return }
  $a.signal='Codex desktop'
  $a.revision="$($live.id)/$($live.at)/$($live.status)"
  $a.pending=$false
  if ($live.started -gt ([DateTimeOffset]$mtime).ToUnixTimeMilliseconds()+1000) {
    # Never present the previous turn's task or tool errors as current.
    $a.task=''; $a.errors=0; $a.lastError=''; $a.edits=@(); $a.files=@(); $a.log=@()
  }
  if ($a.cwd -and $live.edits) {
    $paths=@()
    foreach ($entry in @($live.edits)+@($a.edits)) {
      if (!$entry -or $paths.Count -ge 32) { continue }
      try {
        $full=[IO.Path]::GetFullPath([IO.Path]::Combine($a.cwd,"$entry"))
        if ($paths -notcontains $full) { $paths+=$full }
      } catch {}
    }
    $a.edits=$paths
  }
  switch ($live.status) {
    'completed' { $a.kind='done'; $a.now='Finished the turn' }
    'interrupted' { $a.kind='done'; $a.now='Turn aborted' }
    'failed' { $a.kind='done'; $a.now='Turn failed'; $a.errors=1; $a.lastError='Check Codex for the error' }
    'inProgress' {
      $a.kind='think'; $a.now='Turn in progress'
      if (!$live.finishedItem) {
        switch ($live.item) {
          'commandExecution' { $a.kind='run'; $a.now='Running a command' }
          'fileChange' { $a.kind='type'; $a.now='Editing files' }
          'webSearch' { $a.kind='web'; $a.now='Searching' }
          'collabAgentToolCall' { $a.kind='delegate'; $a.now='Coordinating agents' }
          'agentMessage' { $a.kind='type'; $a.now='Writing a response' }
          'mcpToolCall' { $a.kind='run'; $a.now='Using a tool' }
        }
      }
    }
    default { $a.kind='quiet'; $a.now='Turn state unavailable' }
  }
}

# Claude Code writes the job title of each helper beside its transcript. It says far more than an ID.
$helperTitles=@{}
function Get-HelperTitle($a) {
  if (!$a.sub -or $a.source -ne 'claude' -or $a.id -notlike '*.jsonl') { return '' }
  if ($helperTitles.ContainsKey($a.id)) { return $helperTitles[$a.id] }
  $file=[IO.FileInfo]::new(($a.id -replace '\.jsonl$','.meta.json'))
  # It can appear just after the transcript, so look again while it is missing.
  if (!$file.Exists -or !$file.Length -or $file.Length -gt 65536) { return '' }
  try { $title=([IO.File]::ReadAllText($file.FullName) | ConvertFrom-Json -ErrorAction Stop).description } catch { return '' }
  if ($title -isnot [string] -or !$title.Trim()) { return '' }
  return ($helperTitles[$a.id]=Short $title 60)
}

# People who shaped computing and science, and first names from around the world. Short ones stay readable on the floor.
$crewNames=@'
Ada Alan Grace Linus Hedy Dennis Radia Ken Barbara Guido Margaret Tim Donald Edsger Frances Leslie Katherine Annie Joan Karen Evelyn Shafi Lynn Adele Anita Dorothy
Jean Betty Kay Marlyn Sophie Elsie Ivan Vint Larry Bjarne Niklaus Tony Brian Rasmus Yukihiro Anders James Brendan Butler Douglas Seymour Marvin Konrad Blaise Emmy Sofia
Rosalind Vera Carl Nikola Mary Chien Lise Srinivasa Maryam Johannes Galileo Hypatia Aryabhata Omar Fatima Zhang Hua Shen Tycho Kepler Isaac Leonhard Pierre Emilie Maria Caroline
Henrietta Cecilia Jocelyn Subra Chandra Satyendra Homi Asima Kamala Janaki Wangari Mae Sally Valentina Yuri Neil Buzz Eileen Peggy Kalpana Sunita Roberta Chris Jerrie Stephanie Nancy
Mildred Donna Andrea Jennifer Emmanuelle Youyou Rita Gertrude Christiane Ruth Esther Jane Dian Rachel Sylvia Jacques Alfred Charles Gregor Louis Marie Irene Antoine Dmitri Linnea Ingrid
Astrid Freya Signe Runa Leif Bjorn Soren Niels Hans Ole Tove Selma Alva Greta Elin Maja Akira Hana Kenji Yuki Ren Sora Haruki Naoko Emi Kaito
Mika Jin Mei Lian Bao Linh Thuy Minh Anh Arjun Priya Ravi Meera Kiran Anika Tariq Leila Yasmin Samir Nadia Zara Amir Farah Idris Amara Kofi
Ama Zola Thabo Nia Imani Chinua Ngozi Tunde Folami Sade Diego Lucia Mateo Camila Paloma Rafael Ines Joaquin Marisol Thiago Bruna Iara Caio Tomas Elena Nikos
Ariadne Leonidas Calliope Dario Bianca Enzo Fiorella Milo Otto Clara Felix Anselm Odile Remy Colette Basile Margot Piotr Zofia Halina Milan Zdenka Mila Boris Olga Pavel
Anya Lev Tamar Noam Shira Eitan
'@ -split '\s+'

# The same session keeps its name across restarts, and two people on the floor never share one.
function Get-CrewName($base) {
  if ($meta.crew[$base]) { return $meta.crew[$base] }
  $here=@($cache.Keys | ForEach-Object { [IO.Path]::GetFileNameWithoutExtension($_) })
  $taken=@($meta.crew.Keys | Where-Object { $here -contains $_ } | ForEach-Object { $meta.crew[$_] })+@($meta.names.Values)
  $start=0
  foreach ($c in $base.ToCharArray()) { $start=($start*31+[int]$c) % 65521 }
  $name=''
  for ($round=1;!$name;$round++) {
    for ($i=0;$i -lt $crewNames.Count;$i++) {
      $try=$crewNames[($start+$i) % $crewNames.Count]+$(if ($round -gt 1) { " $round" })
      if ($taken -notcontains $try) { $name=$try; break }
    }
  }
  if ($meta.crew.Count -ge 300) { foreach ($old in @($meta.crew.Keys)) { if ($here -notcontains $old) { $meta.crew.Remove($old) } } }
  $meta.crew[$base]=$name
  Save-Meta
  return $name
}

# A name says who it is. The title says what the chat or helper is about.
function Set-OfficeName($a) {
  $base=$a.sessionKey
  # Providers can give a helper a real nickname. For a lead, the same field holds the chat title.
  $nickname=if ($a.sub -and $a.providerName -match '^\S{1,20}$') { $a.providerName } else { '' }
  $a.title=if ($a.providerName -and !$nickname) { $a.providerName } else { Get-HelperTitle $a }
  $a.customName=if ($meta.names.ContainsKey($base)) { $meta.names[$base] } elseif ($nickname) { $nickname } else { Get-CrewName $base }
  $script:resolvedNames[$base]=$a.customName
}
function Get-OfficeName($base) {
  if ($meta.names.ContainsKey($base)) { return $meta.names[$base] }
  if ($script:resolvedNames[$base]) { return $script:resolvedNames[$base] }
  return $base.Substring([Math]::Max(0,$base.Length-8))
}
