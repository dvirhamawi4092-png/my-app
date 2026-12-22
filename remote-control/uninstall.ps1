# Removes the server, its password and its private address. Python and Tailscale stay installed.
$home_ = Join-Path $env:LOCALAPPDATA 'RemoteControl'
$tailscale = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
if (Test-Path $tailscale) { & $tailscale serve --https=443 off }
Get-CimInstance Win32_Process -Filter "Name='pythonw.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($home_) -and $_.CommandLine.Contains('server.py') } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 1
Remove-Item (Join-Path ([Environment]::GetFolderPath('Startup')) 'RemoteControl.lnk') -ErrorAction SilentlyContinue
if (Test-Path $home_) { Remove-Item $home_ -Recurse -Force }
Write-Host 'Removed.'
