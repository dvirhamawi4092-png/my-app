# Home Hub - stop and remove automatic start. Your data stays in %LOCALAPPDATA%\HomeHub\data.
$port = 8787
[System.Net.WebRequest]::DefaultWebProxy = $null
try {
  Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/api/shutdown" -ContentType 'application/json' -Body '{"confirm":true}' -TimeoutSec 5 | Out-Null
  Write-Host 'Home Hub stopped.'
} catch { Write-Host 'Home Hub was not running.' }
$startupLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'Home Hub.lnk'
$desktopLink = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Home Hub.url'
foreach ($f in @($startupLink, $desktopLink)) { if (Test-Path $f) { Remove-Item $f -Force } }
Write-Host 'Automatic start and the desktop shortcut were removed.'
Write-Host ('Your data is still in ' + (Join-Path $env:LOCALAPPDATA 'HomeHub\data') + ' - delete that folder to remove everything.')
