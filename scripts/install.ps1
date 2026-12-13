[CmdletBinding()]
param(
    [switch]$InstallDeps,
    [string]$BinaryPath = "",
    [string]$Repo = "SecretLUL/RClickDL"
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$RepoRoot = if ($PSScriptRoot) { Split-Path -Parent $PSScriptRoot } else { "" }
$HostDir = if ($RepoRoot) { Join-Path $RepoRoot "host" } else { "" }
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
} elseif ($HostDir -and (Test-Path (Join-Path $HostDir "go.mod")) -and (Get-Command go -ErrorAction SilentlyContinue)) {
    Write-Host "Building rcdl-host.exe from local source..."
    Push-Location $HostDir
    try {
        go build -trimpath -ldflags="-s -w" -o $BinTarget ./cmd/rcdl-host
        if ($LASTEXITCODE -ne 0) { throw "go build failed with exit code $LASTEXITCODE" }
    } finally {
        Pop-Location
    }
} else {
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64" -or $env:PROCESSOR_ARCHITEW6432 -eq "ARM64") { "arm64" } else { "amd64" }
    $downloadUrl = "https://github.com/$Repo/releases/latest/download/rcdl-host-windows-$arch.exe"
    $tmpBin = Join-Path $InstallDir "rcdl-host.exe.download"
    Write-Host "Downloading prebuilt rcdl-host ($arch) from GitHub Releases..."
    try {
        Invoke-WebRequest -Uri $downloadUrl -OutFile $tmpBin -UseBasicParsing
        Move-Item -Path $tmpBin -Destination $BinTarget -Force
    } catch {
        if (Test-Path $tmpBin) { Remove-Item $tmpBin -Force -ErrorAction SilentlyContinue }
        throw "Failed to download $downloadUrl : $($_.Exception.Message)"
    }
}

$manifestObj = [ordered]@{
    name               = "com.rcdl.host"
    description        = "RClickDL (RCDL) local yt-dlp native messaging host"
    path               = $BinTarget
    type               = "stdio"
    allowed_extensions = @("rclickdl@rcdl.local", "rclickdl-beta@rcdl.local")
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

$installedSomething = $false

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
            try {
                $answer = Read-Host "Install $CmdName now via winget ($WingetId)? [Y/n]"
                $doInstall = ($answer -eq "" -or $answer -match "^[YyJj]")
            } catch {
                $doInstall = $false
            }
        }
        if ($doInstall) {
            Write-Host "Installing $WingetId via winget..."
            winget install --id $WingetId --exact --accept-source-agreements --accept-package-agreements
            $script:installedSomething = $true
        }
    } else {
        Write-Host "  Install manually: winget install $WingetId" -ForegroundColor Yellow
    }
}

Write-Host ""
Write-Host "Checking media dependencies..." -ForegroundColor Cyan
Check-OrInstallTool -CmdName "yt-dlp" -WingetId "yt-dlp.yt-dlp"
Check-OrInstallTool -CmdName "ffmpeg" -WingetId "Gyan.FFmpeg"

if ($installedSomething) {
    # Refresh PATH in this session so --check finds newly installed tools
    $machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machinePath;$userPath"
}

Write-Host ""
Write-Host "Running host self-check:" -ForegroundColor Cyan
& $BinTarget --check
Write-Host ""
Write-Host "Done! Return to Firefox (or click 'Check Connection' on the RClickDL setup page)." -ForegroundColor Green
