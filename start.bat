@echo off
cd /d "%~dp0"
call npm install || goto :fail
call npm run build || goto :fail
echo.
echo Open http://localhost:3000 in your browser. Keep this window open.
call npm start
:fail
pause
