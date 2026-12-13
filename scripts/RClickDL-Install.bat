@echo off
setlocal
title RClickDL Companion Host Installer

echo ================================================
echo   RClickDL (RCDL) Companion Host Installer
echo ================================================
echo.
echo This script runs the open-source PowerShell installer:
echo   https://raw.githubusercontent.com/SecretLUL/RClickDL/main/scripts/install.ps1
echo.
echo It installs rcdl-host.exe into %%LOCALAPPDATA%%\RClickDL,
echo registers Firefox Native Messaging (HKCU), and checks yt-dlp/ffmpeg.
echo No administrator privileges are required.
echo.

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; irm 'https://raw.githubusercontent.com/SecretLUL/RClickDL/main/scripts/install.ps1' | iex"

if errorlevel 1 (
    echo.
    echo [ERROR] Installation failed. See the message above for details.
)

echo.
pause
endlocal
