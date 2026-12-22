# Installs the remote control server for the current Windows user. Safe to run again.
$ErrorActionPreference = 'Stop'
$port = 8765
$app = $PSScriptRoot
$home_ = Join-Path $env:LOCALAPPDATA 'RemoteControl'
$venv = Join-Path $home_ 'venv'

function Update-Path {
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Run($exe) {
    & $exe @args
    if ($LASTEXITCODE -ne 0) { throw "Command failed: $exe $args" }
}
function Find-Python {
    # The "python" that ships with Windows is only a link to the Store, so ask for the version.
    $found = @(Get-Command py, python -ErrorAction SilentlyContinue | ForEach-Object { $_.Source })
    $found += Get-ChildItem "$env:LOCALAPPDATA\Programs\Python\Python3*\python.exe" -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName }
    foreach ($exe in $found) {
        try {
            $path = & $exe -c "import sys; print(sys.executable if sys.version_info >= (3, 10) else '')" 2>$null
            if ($LASTEXITCODE -eq 0 -and $path) { return $path }
        } catch { }
    }
}
function Find-Tailscale {
    $cmd = Get-Command tailscale -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $path = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
    if (Test-Path $path) { return $path }
}

Write-Host "`n[1/4] Python" -ForegroundColor Cyan
$python = Find-Python
if (-not $python) {
    Run winget install --id Python.Python.3.12 --exact --scope user --accept-package-agreements --accept-source-agreements
    Update-Path
    $python = Find-Python
    if (-not $python) { throw 'Python was installed but not found. Close this window and run install.bat again.' }
}
Write-Host "Using $python"

Write-Host "`n[2/4] Server" -ForegroundColor Cyan
New-Item -ItemType Directory -Force $home_ | Out-Null
# Stop only our own earlier copy, recognised by its private Python folder and script.
Get-CimInstance Win32_Process -Filter "Name='pythonw.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($home_) -and $_.CommandLine.Contains('server.py') } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 1
if (-not (Test-Path "$venv\Scripts\python.exe")) { Run $python -m venv $venv }
Run "$venv\Scripts\python.exe" -m pip install --quiet --disable-pip-version-check -r "$app\requirements.txt"
Copy-Item "$app\server.py", "$app\desktop.py" $home_ -Force
Copy-Item "$app\static" $home_ -Recurse -Force
$password = $null
if (-not (Test-Path "$home_\config.json")) { $password = Run "$venv\Scripts\python.exe" "$home_\server.py" --new-password }

# Start with Windows, in the user's own session (a service could not see the screen).
$link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'RemoteControl.lnk'))
$link.TargetPath = "$venv\Scripts\pythonw.exe"
$link.Arguments = "`"$home_\server.py`" --port $port"
$link.WorkingDirectory = $home_
$link.Save()
Start-Process "$venv\Scripts\pythonw.exe" -ArgumentList "`"$home_\server.py`" --port $port" -WorkingDirectory $home_
$up = $false
foreach ($i in 1..20) {
    Start-Sleep -Milliseconds 500
    try { Invoke-RestMethod "http://127.0.0.1:$port/api/me" | Out-Null; $up = $true; break } catch { }
}
if (-not $up) { throw "The server did not start. See $home_\server.log" }
Write-Host 'The server is running and will start with Windows.'
if ($password) {
    Write-Host "`n    PASSWORD:  $password`n" -ForegroundColor Green
    Write-Host 'Write it down - it is not shown again.'
}

Write-Host "`n[3/4] Tailscale (private network between your devices)" -ForegroundColor Cyan
$tailscale = Find-Tailscale
if (-not $tailscale) {
    Run winget install --id Tailscale.Tailscale --exact --accept-package-agreements --accept-source-agreements
    Update-Path
    $tailscale = Find-Tailscale
    if (-not $tailscale) { throw 'Tailscale was installed but not found. Restart the PC and run install.bat again.' }
}
$state = (& $tailscale status --json | Out-String | ConvertFrom-Json).BackendState
if ($state -ne 'Running') {
    Write-Host 'If a browser opens, sign in with the same account you will use on the phone.'
    Run $tailscale up
}

Write-Host "`n[4/4] Private HTTPS address" -ForegroundColor Cyan
Write-Host 'If a link appears below, open it and approve HTTPS (first time only).'
Run $tailscale serve --bg $port
$name = ((& $tailscale status --json | Out-String | ConvertFrom-Json).Self.DNSName).TrimEnd('.')

Write-Host "`nDone. On the phone, with Tailscale connected, open:" -ForegroundColor Green
Write-Host "`n    https://$name`n" -ForegroundColor Green
