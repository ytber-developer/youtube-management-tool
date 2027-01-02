@echo off
chcp 65001 >nul
title YTB Tool - Cai dat / Cap nhat
setlocal
rem ============================================================================
rem  File DUY NHAT can co tren Windows. Dat no vao thu muc trong (vi du D:\YTB-Tool) roi bam dup.
rem  No tu tai Node.js, Git, yt-dlp, clone code tu GitHub, cai thu vien, tao database, build giao dien,
rem  roi tao start.bat / stop.bat / update.bat. Chay lai file nay bat cu luc nao = cap nhat tat ca.
rem  Chi can co san: Windows 10 1803+ (co curl va tar), Google Chrome, Internet.
rem ============================================================================
set "REPO=https://github.com/ytber-developer/youtube-management-tool.git"
set "BRANCH=feature/content-pipeline"
set "NODE_VER=20.18.1"
set "GIT_TAG=v2.47.1.windows.1"
set "GIT_VER=2.47.1"

set "ROOT=%~dp0"
cd /d "%ROOT%"
set "PATH=%ROOT%node;%ROOT%git\cmd;%PATH%"
set PUPPETEER_SKIP_DOWNLOAD=1

echo Thu muc cai dat: %ROOT%
echo.
where curl.exe >nul 2>nul || ( echo [!] Thieu curl.exe - can Windows 10 ban 1803 tro len & goto :fail )
where tar.exe >nul 2>nul || ( echo [!] Thieu tar.exe - can Windows 10 ban 1803 tro len & goto :fail )

echo [1/7] Node.js
if not exist "node\node.exe" call :get_node
if errorlevel 1 goto :fail

echo [2/7] Git
if not exist "git\cmd\git.exe" call :get_git
if errorlevel 1 goto :fail

echo [3/7] yt-dlp
if not exist "bin\yt-dlp.exe" call :get_ytdlp
if errorlevel 1 goto :fail

echo [4/7] Lay code tu GitHub (%BRANCH%)
call :sync_code
if errorlevel 1 goto :fail

echo.
echo [5/7] Cai thu vien (lan dau mat vai phut)
pushd app
call npm install --no-audit --no-fund || ( popd & goto :fail )

echo.
echo [6/7] Tao / cap nhat database (giu nguyen du lieu neu da co)
node src\database\migrate.js || ( popd & goto :fail )

echo.
echo [7/7] Build giao dien
set NEXT_PUBLIC_API_URL=http://localhost:3006
call npm run build -w frontend || ( popd & goto :fail )
popd

copy /y "app\windows\start.bat" "%ROOT%start.bat" >nul
copy /y "app\windows\stop.bat" "%ROOT%stop.bat" >nul
copy /y "app\windows\update.bat" "%ROOT%update.bat" >nul

echo.
echo ============================================================
echo  XONG. Bam start.bat de chay tool (http://localhost:3000).
echo  Database cu: tat tool, dan file vao app\tool_ytb.db.
echo  Cap nhat code moi tu git: bam update.bat.
echo ============================================================
pause
exit /b 0

:sync_code
rem (khong gan-roi-dung bien trong cung mot khoi ngoac, batch se doc gia tri cu)
if exist "app\.git" goto :do_pull
if exist "app" ( echo [!] Thu muc app da ton tai nhung khong phai repo git. Doi ten hoac xoa no roi chay lai. & exit /b 1 )
set "CLONE_URL=%REPO%"
if exist "github.token" call :token_url
git clone --branch %BRANCH% "%CLONE_URL%" app || exit /b 1
git -C app config core.longpaths true
exit /b 0

:do_pull
pushd app
git checkout -- package-lock.json frontend/package-lock.json >nul 2>nul
git pull --ff-only
set "RC=%errorlevel%"
popd
exit /b %RC%

:get_node
curl.exe -L -f -sS -o "%TEMP%\ytb-node.zip" "https://nodejs.org/dist/v%NODE_VER%/node-v%NODE_VER%-win-x64.zip" || exit /b 1
mkdir node
tar -xf "%TEMP%\ytb-node.zip" -C node --strip-components=1 || exit /b 1
del "%TEMP%\ytb-node.zip" >nul 2>nul
exit /b 0

:get_git
curl.exe -L -f -sS -o "%TEMP%\ytb-git.zip" "https://github.com/git-for-windows/git/releases/download/%GIT_TAG%/MinGit-%GIT_VER%-64-bit.zip" || exit /b 1
mkdir git
tar -xf "%TEMP%\ytb-git.zip" -C git || exit /b 1
del "%TEMP%\ytb-git.zip" >nul 2>nul
exit /b 0

:get_ytdlp
mkdir bin 2>nul
curl.exe -L -f -sS -o "bin\yt-dlp.exe" "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe" || exit /b 1
exit /b 0

:token_url
rem Repo private: file github.token (1 dong) chua GitHub token chi doc
set /p GH_TOKEN=<github.token
set "CLONE_URL=https://%GH_TOKEN%@github.com/ytber-developer/youtube-management-tool.git"
exit /b 0

:fail
echo.
echo [!] Cai dat loi o buoc tren. Xem thong bao phia tren, khac phuc roi chay lai file nay.
pause
exit /b 1
