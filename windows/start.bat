@echo off
chcp 65001 >nul
title YTB Tool
cd /d "%~dp0"
set "PATH=%~dp0node;%~dp0git\cmd;%PATH%"

if not exist "app\frontend\.next\BUILD_ID" (
  echo Chua build giao dien. Hay chay setup-windows.bat hoac update.bat truoc.
  pause
  exit /b 1
)

where chrome >nul 2>nul
if errorlevel 1 if not exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" if not exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" if not exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" (
  echo [!] Chua thay Google Chrome. Hay cai Chrome roi chay lai: https://www.google.com/chrome/
  pause
  exit /b 1
)

call stop.bat nopause >nul 2>nul

rem Cau hinh dat thang o day, khong phu thuoc file .env
set PORT=3006
set HOST=127.0.0.1
set NODE_ENV=production
set "YTDLP_BIN=%~dp0bin\yt-dlp.exe"

echo Dang cap nhat database...
pushd app
"%~dp0node\node.exe" src\database\migrate.js
if errorlevel 1 ( popd & echo [!] Migration loi & pause & exit /b 1 )
popd

echo Dang khoi dong backend (cong 3006)...
start "YTB Tool - Backend" /min /d "%~dp0app" cmd /k ""%~dp0node\node.exe" src\server.js"

echo Dang khoi dong giao dien (cong 3000)...
set PORT=3000
set HOSTNAME=127.0.0.1
start "YTB Tool - Web" /min /d "%~dp0app\frontend" cmd /k ""%~dp0node\node.exe" ..\node_modules\next\dist\bin\next start -p 3000 -H 127.0.0.1"

timeout /t 8 /nobreak >nul
start "" http://localhost:3000
echo.
echo Tool dang chay tai http://localhost:3000  (tat bang stop.bat)
pause
