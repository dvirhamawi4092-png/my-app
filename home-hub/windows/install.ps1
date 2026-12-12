# Home Hub - install / update (Windows PowerShell 5.1 compatible, ASCII only).
# Copies the program to %LOCALAPPDATA%\HomeHub, keeps your data (names, history, settings),
# starts Home Hub in the background at every sign-in, and restarts it now. Nothing is downloaded.
$ErrorActionPreference = 'Stop'
$port = 8787
$src = Split-Path -Parent $PSScriptRoot
$dst = Join-Path $env:LOCALAPPDATA 'HomeHub'

function Say([string]$text, [string]$color = 'Gray') { Write-Host $text -ForegroundColor $color }

# Is something listening on the hub's port? A plain TCP connection: no HTTP, no proxy, no IPv6 surprises.
function Test-HubRunning {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $task = $client.ConnectAsync('127.0.0.1', $port)
    return ($task.Wait(1500) -and $client.Connected)
  } catch { return $false } finally { $client.Close() }
}

# Talk to the hub on this computer directly, never through a proxy.
[System.Net.WebRequest]::DefaultWebProxy = $null

Say ''
Say '  Home Hub - install / update' 'Cyan'
Say ''

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Say 'Node.js is not installed. Install it from https://nodejs.org (LTS) and run this again.' 'Red'
  exit 1
}
if (-not (Test-Path (Join-Path $src 'server.js'))) {
  Say "server.js was not found next to this script ($src)." 'Red'
  exit 1
}
$sameFolder = ((Resolve-Path $src).Path.TrimEnd('\') -ieq $dst.TrimEnd('\'))

# 1. Stop the running hub (it saves everything first).
if (Test-HubRunning) {
  Say '1/4  Stopping the running Home Hub...'
  try {
    Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/api/shutdown" -ContentType 'application/json' -Body '{"confirm":true}' -TimeoutSec 5 | Out-Null
  } catch { }
  for ($i = 0; $i -lt 20; $i++) { if (-not (Test-HubRunning)) { break }; Start-Sleep -Milliseconds 500 }
  if (Test-HubRunning) {
    Say '     An older Home Hub is still open in a black window.' 'Yellow'
    Say '     Close that window, then press Enter here.' 'Yellow'
    Read-Host | Out-Null
  }
  if (Test-HubRunning) { Say 'Home Hub is still running. Close it and run install.cmd again.' 'Red'; exit 1 }
} else {
  Say '1/4  Home Hub is not running.'
}

# 2. Copy the program (never the data folders).
if ($sameFolder) {
  Say '2/4  Running from the installed folder - nothing to copy.'
} else {
  Say "2/4  Copying the program to $dst"
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  $exclude = @((Join-Path $src 'data'), (Join-Path $src 'data-demo'), (Join-Path $src 'logs'))
  & robocopy $src $dst /E /XD $exclude /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { Say "Copy failed (robocopy code $LASTEXITCODE)." 'Red'; exit 1 }
}

# 3. Keep your data. On a first install, bring names and history from the folder you used before.
$dstData = Join-Path $dst 'data'
if (Test-Path (Join-Path $dstData 'devices.json')) {
  Say '3/4  Your device names and history are kept.'
} else {
  $candidates = @()
  $here = Join-Path $src 'data\devices.json'
  if (Test-Path $here) { $candidates += Get-Item $here }
  $root = Split-Path (Split-Path (Split-Path $src -Parent) -Parent) -Parent
  if ($root -and ($root.Length -gt 3)) {
    $candidates += Get-ChildItem -Path $root -Filter 'devices.json' -Recurse -Depth 5 -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -match '\\home-hub\\data\\devices\.json$' }
  }
  $best = $candidates | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($best) {
    Say "3/4  Bringing your device names and history from $($best.DirectoryName)"
    New-Item -ItemType Directory -Force -Path $dstData | Out-Null
    Copy-Item -Path (Join-Path $best.DirectoryName '*') -Destination $dstData -Recurse -Force
  } else {
    Say '3/4  First install - starting with an empty device list.'
  }
}

# 4. Start in the background at sign-in, desktop shortcut, start now.
$wscript = Join-Path $env:WINDIR 'System32\wscript.exe'
$launcher = Join-Path $dst 'windows\hub-hidden.js'
$shell = New-Object -ComObject WScript.Shell
$startup = [Environment]::GetFolderPath('Startup')
$lnk = $shell.CreateShortcut((Join-Path $startup 'Home Hub.lnk'))
$lnk.TargetPath = $wscript
$lnk.Arguments = '"' + $launcher + '"'
$lnk.WorkingDirectory = $dst
$lnk.Description = 'Home Hub - starts in the background'
$lnk.Save()
$desktop = [Environment]::GetFolderPath('Desktop')
$url = "[InternetShortcut]`r`nURL=http://localhost:$port/`r`nIconFile=$dst\public\favicon.ico`r`nIconIndex=0`r`n"
Set-Content -Path (Join-Path $desktop 'Home Hub.url') -Value $url -Encoding ASCII

Say '4/4  Starting Home Hub in the background...'
Start-Process -FilePath $wscript -ArgumentList ('"' + $launcher + '"') -WorkingDirectory $dst
$up = $false
for ($i = 0; $i -lt 60; $i++) { if (Test-HubRunning) { $up = $true; break }; Start-Sleep -Milliseconds 500 }
Say ''
if ($up) {
  Say '  Done! Home Hub is running in the background.' 'Green'
  Say '  - It starts by itself every time you sign in to Windows.'
  Say '  - Open it with the "Home Hub" icon on the desktop, or http://localhost:8787'
  Say '  - To update later: download the new zip, extract it, run install.cmd again.'
  Start-Process "http://localhost:$port/"
} else {
  Say '  Home Hub did not start. The log is in:' 'Red'
  Say "  $dst\logs\hub.log" 'Red'
}
Say ''
