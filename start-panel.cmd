@echo off
rem Runs the panel in this window. It guides you through setting up SixM and runs the server. Ctrl+C stops both.
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 22.13 or newer first: https://nodejs.org/ & pause & exit /b 1)
set NODE_NO_WARNINGS=1
node server.js
pause
