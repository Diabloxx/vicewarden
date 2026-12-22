@echo off
rem Runs the panel in this window. It guides you through setting up SixM and runs the server. Ctrl+C stops both.
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 22.13 or newer first: https://nodejs.org/ & pause & exit /b 1)
set NODE_NO_WARNINGS=1
set VICEWARDEN_RESTARTS=1
rem The panel ends with 75 after an update, to be started again. Keep this on one line: an update may replace this file.
:run
node server.js & if errorlevel 75 if not errorlevel 76 goto run
if not defined CI pause
