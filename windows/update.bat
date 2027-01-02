@echo off
chcp 65001 >nul
title YTB Tool - Update
cd /d "%~dp0"
set "PATH=%~dp0node;%~dp0git\cmd;%PATH%"
set PUPPETEER_SKIP_DOWNLOAD=1

echo [1/5] Tat tool...
call stop.bat nopause >nul 2>nul

echo [2/5] Keo code moi tu git...
pushd app
git checkout -- package-lock.json frontend/package-lock.json >nul 2>nul
git pull --ff-only || ( popd & goto :fail )
popd

echo.
echo [3/5] Cai thu vien...
pushd app
call npm install --no-audit --no-fund || ( popd & goto :fail )

echo.
echo [4/5] Cap nhat database...
node src\database\migrate.js || ( popd & goto :fail )

echo.
echo [5/5] Build giao dien...
set NEXT_PUBLIC_API_URL=http://localhost:3006
call npm run build -w frontend || ( popd & goto :fail )
popd

copy /y "app\windows\start.bat" "%~dp0start.bat" >nul
copy /y "app\windows\stop.bat" "%~dp0stop.bat" >nul

echo.
echo === UPDATE XONG. Bam start.bat de chay lai. ===
pause
exit /b 0

:fail
echo.
echo [!] Update loi o buoc tren. Neu bao "not possible to fast-forward" hoac xung dot: code trong app\ bi sua tay, hay chay: git -C app stash
pause
exit /b 1
