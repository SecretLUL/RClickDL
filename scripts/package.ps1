[CmdletBinding()]
param(
    [switch]$Sign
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

$OutXpi = Join-Path $DistDir "rclickdl-$Version.xpi"
if (Test-Path $OutXpi) { Remove-Item $OutXpi -Force }

# Build standard ZIP with forward-slash entry names (compatible with Firefox on Windows & Linux)
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$zip = [System.IO.Compression.ZipFile]::Open($OutXpi, [System.IO.Compression.ZipArchiveMode]::Create)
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

Write-Host "Packaged unsigned extension: $OutXpi" -ForegroundColor Green
Write-Host "For permanent installation in Firefox Release, sign unlisted with:" -ForegroundColor Yellow
Write-Host "  .\scripts\package.ps1 -Sign"
