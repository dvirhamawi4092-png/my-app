@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Run: winget install OpenJS.NodeJS.LTS & pause & exit /b 1)
echo.
echo   Home Hub is running. Keep this window open (you can minimize it).
echo   Closing this window stops the hub.
echo.
start "" http://localhost:8787
node server.js
pause
