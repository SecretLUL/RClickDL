[CmdletBinding()]
param(
    [switch]$Sign,
    [switch]$AmoZip
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$ExtDir = Join-Path $RepoRoot "extension"
$DistDir = Join-Path $RepoRoot "dist"
$Manifest = Get-Content (Join-Path $ExtDir "manifest.json") -Raw | ConvertFrom-Json
$Version = $Manifest.version

New-Item -ItemType Directory -Path $DistDir -Force | Out-Null

if ($Sign) {
    if (-not $env:AMO_JWT_ISSUER -or -not $env:AMO_JWT_SECRET) {
        throw "Set AMO_JWT_ISSUER and AMO_JWT_SECRET environment variables before running -Sign. Generate them at https://addons.mozilla.org/developers/addon/api/key/"
    }
    Write-Host "Signing unlisted XPI via Mozilla AMO (web-ext)..." -ForegroundColor Cyan
    npx --yes web-ext sign `
        --channel=unlisted `
        --source-dir $ExtDir `
        --artifacts-dir $DistDir `
        --api-key $env:AMO_JWT_ISSUER `
        --api-secret $env:AMO_JWT_SECRET
    if ($LASTEXITCODE -ne 0) { throw "web-ext sign failed with exit code $LASTEXITCODE" }
    Write-Host "Signed .xpi saved in $DistDir" -ForegroundColor Green
    exit 0
}

$OutFile = if ($AmoZip) {
    Join-Path $DistDir "rclickdl-$Version-amo.zip"
} else {
    Join-Path $DistDir "rclickdl-$Version.xpi"
}
if (Test-Path $OutFile) { Remove-Item $OutFile -Force }

# Build standard ZIP with forward-slash entry names (compatible with AMO & Firefox on Windows/Linux)
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$zip = [System.IO.Compression.ZipFile]::Open($OutFile, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    $files = Get-ChildItem -Path $ExtDir -Recurse -File
    foreach ($file in $files) {
        $rel = $file.FullName.Substring($ExtDir.Length + 1).Replace('\', '/')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $zip,
            $file.FullName,
            $rel,
            [System.IO.Compression.CompressionLevel]::Optimal
        ) | Out-Null
    }
} finally {
    $zip.Dispose()
}

if ($AmoZip) {
    Write-Host "Packaged AMO submission archive: $OutFile" -ForegroundColor Green
    Write-Host "Upload at: https://addons.mozilla.org/developers/addon/submit/distribution" -ForegroundColor Cyan
} else {
    Write-Host "Packaged unsigned extension: $OutFile" -ForegroundColor Green
    Write-Host "For AMO submission zip: .\scripts\package.ps1 -AmoZip" -ForegroundColor Yellow
}
