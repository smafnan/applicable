@echo off
rem Starts Applicable on this computer and opens it in the browser.
cd /d "%~dp0"
node scripts\launch.mjs
if errorlevel 1 pause
