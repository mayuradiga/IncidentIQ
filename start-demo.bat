@echo off
rem Demo mode: unacknowledged incidents escalate after 60 seconds.
set ESCALATE_SECONDS=60
set DEMO_LOGIN=true
call "%~dp0start.bat"
