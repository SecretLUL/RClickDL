$ErrorActionPreference = "Continue"

Write-Host "=== RClickDL Dependency Check ===" -ForegroundColor Cyan

# Refresh PATH from Registry first in case winget packages were recently installed
$machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
$env:Path = "$machinePath;$userPath"

$hasYtdlp = $null -ne (Get-Command yt-dlp -ErrorAction SilentlyContinue)
$hasFfmpeg = $null -ne (Get-Command ffmpeg -ErrorAction SilentlyContinue)

if ($hasYtdlp -and $hasFfmpeg) {
    Write-Host "[OK] yt-dlp and ffmpeg are already installed." -ForegroundColor Green
    exit 0
}

$hasWinget = $null -ne (Get-Command winget -ErrorAction SilentlyContinue)

function Install-WingetPackage {
    param([string]$Name, [string]$Id)
    Write-Host "Installing $Name ($Id) via winget..." -ForegroundColor Yellow
    winget install --id $Id --exact --accept-source-agreements --accept-package-agreements
}

if (-not $hasYtdlp) {
    if ($hasWinget) {
        Install-WingetPackage -Name "yt-dlp" -Id "yt-dlp.yt-dlp"
    } else {
        Write-Host "[MISSING] yt-dlp not found and winget is unavailable. Install manually: https://github.com/yt-dlp/yt-dlp" -ForegroundColor Yellow
    }
}

if (-not $hasFfmpeg) {
    if ($hasWinget) {
        Install-WingetPackage -Name "ffmpeg" -Id "Gyan.FFmpeg"
    } else {
        Write-Host "[MISSING] ffmpeg not found and winget is unavailable. Install manually: https://ffmpeg.org/download.html" -ForegroundColor Yellow
    }
}

# Refresh PATH again for final verification
$machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
$env:Path = "$machinePath;$userPath"

$hostExe = Join-Path $PSScriptRoot "rcdl-host.exe"
if (Test-Path $hostExe) {
    Write-Host ""
    & $hostExe --check
}

exit 0
