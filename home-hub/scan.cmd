@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Run: winget install OpenJS.NodeJS.LTS & pause & exit /b 1)
node scan.js
pause
