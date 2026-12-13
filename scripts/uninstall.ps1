$ErrorActionPreference = "Stop"

$InstallDir = Join-Path $env:LOCALAPPDATA "RClickDL"
$RegKey = "HKCU:\Software\Mozilla\NativeMessagingHosts\com.rcdl.host"

if (Test-Path $RegKey) {
    Remove-Item -Path $RegKey -Recurse -Force
    Write-Host "Removed Registry key: $RegKey" -ForegroundColor Green
}

if (Test-Path $InstallDir) {
    Remove-Item -Path $InstallDir -Recurse -Force
    Write-Host "Removed install directory: $InstallDir" -ForegroundColor Green
}

Write-Host "RClickDL native host uninstalled." -ForegroundColor Cyan
