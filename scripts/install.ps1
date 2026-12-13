[CmdletBinding()]
param(
    [switch]$InstallDeps,
    [string]$BinaryPath = ""
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$HostDir = Join-Path $RepoRoot "host"
$InstallDir = Join-Path $env:LOCALAPPDATA "RClickDL"
$BinTarget = Join-Path $InstallDir "rcdl-host.exe"
$ManifestPath = Join-Path $InstallDir "com.rcdl.host.json"
$RegKey = "HKCU:\Software\Mozilla\NativeMessagingHosts\com.rcdl.host"

Write-Host "=== RClickDL (RCDL) Windows Installer ===" -ForegroundColor Cyan

New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null

# Stop any running native host process so rcdl-host.exe can be overwritten cleanly while Firefox is open.
$runningHost = Get-Process -Name "rcdl-host" -ErrorAction SilentlyContinue
if ($runningHost) {
    Write-Host "Stopping running rcdl-host process before update..."
    $runningHost | Stop-Process -Force
    Start-Sleep -Milliseconds 250
}

if ($BinaryPath -and (Test-Path $BinaryPath)) {
    Write-Host "Copying prebuilt host binary from $BinaryPath..."
    Copy-Item -Path $BinaryPath -Destination $BinTarget -Force
} else {
    if (-not (Get-Command go -ErrorAction SilentlyContinue)) {
        throw "Go is not installed. Install Go (https://go.dev/dl/) or pass -BinaryPath to a prebuilt rcdl-host.exe."
    }
    Write-Host "Building rcdl-host.exe..."
    Push-Location $HostDir
    try {
        go build -trimpath -ldflags="-s -w" -o $BinTarget ./cmd/rcdl-host
        if ($LASTEXITCODE -ne 0) { throw "go build failed with exit code $LASTEXITCODE" }
    } finally {
        Pop-Location
    }
}

$manifestObj = [ordered]@{
    name               = "com.rcdl.host"
    description        = "RClickDL (RCDL) local yt-dlp native messaging host"
    path               = $BinTarget
    type               = "stdio"
    allowed_extensions = @("rclickdl@rcdl.local")
}
$manifestJson = ($manifestObj | ConvertTo-Json -Depth 4) + "`n"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($ManifestPath, $manifestJson, $utf8NoBom)

if (-not (Test-Path $RegKey)) {
    New-Item -Path $RegKey -Force | Out-Null
}
Set-ItemProperty -Path $RegKey -Name "(Default)" -Value $ManifestPath

Write-Host "Registered Native Messaging Host in Registry:" -ForegroundColor Green
Write-Host "  Key      : $RegKey"
Write-Host "  Manifest : $ManifestPath"
Write-Host "  Binary   : $BinTarget"

function Check-OrInstallTool {
    param([string]$CmdName, [string]$WingetId)
    $found = Get-Command $CmdName -ErrorAction SilentlyContinue
    if ($found) {
        Write-Host "[OK] $CmdName found at $($found.Source)" -ForegroundColor Green
        return
    }
    Write-Host "[MISSING] $CmdName not found in PATH." -ForegroundColor Yellow
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        $doInstall = $InstallDeps
        if (-not $doInstall) {
            $answer = Read-Host "Install $CmdName now via winget ($WingetId)? [Y/n]"
            $doInstall = ($answer -eq "" -or $answer -match "^[YyJj]")
        }
        if ($doInstall) {
            Write-Host "Installing $WingetId via winget..."
            winget install --id $WingetId --exact --accept-source-agreements --accept-package-agreements
        }
    } else {
        Write-Host "  Install manually: winget install $WingetId" -ForegroundColor Yellow
    }
}

Write-Host ""
Write-Host "Checking media dependencies..." -ForegroundColor Cyan
Check-OrInstallTool -CmdName "yt-dlp" -WingetId "yt-dlp.yt-dlp"
Check-OrInstallTool -CmdName "ffmpeg" -WingetId "Gyan.FFmpeg"

Write-Host ""
Write-Host "Running host self-check:" -ForegroundColor Cyan
& $BinTarget --check
Write-Host ""
Write-Host "Done! Restart Firefox if it was already open." -ForegroundColor Green
