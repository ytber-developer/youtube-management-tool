@echo off
chcp 65001 >nul
echo Dang tat tool...
taskkill /f /fi "WINDOWTITLE eq YTB Tool - Backend*" >nul 2>nul
taskkill /f /fi "WINDOWTITLE eq YTB Tool - Web*" >nul 2>nul
for %%P in (3006 3000) do for /f "tokens=5" %%I in ('netstat -ano ^| findstr ":%%P " ^| findstr LISTENING') do taskkill /f /pid %%I >nul 2>nul
echo Da tat.
if /i not "%~1"=="nopause" pause
