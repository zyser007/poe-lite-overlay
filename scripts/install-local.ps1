<#
.SYNOPSIS
  Builds the current code and installs it on this PC only (nothing is published).

.EXAMPLE
  .\scripts\install-local.ps1
  .\scripts\install-local.ps1 -SkipChecks

.DESCRIPTION
  For trying changes in the real game before they go out to everyone. The version number
  is left alone, so the installed build keeps the last released version: the updater
  offers nothing until a newer release is published with release.ps1, and then updates
  this PC like any other.

  1. Runs the type check and tests (skip with -SkipChecks).
  2. Builds the NSIS installer (signed with %USERPROFILE%\.tauri\poe-lite-overlay.key,
     which the build needs because updater artifacts are on).
  3. Closes the running overlay, installs silently over the current install
     (settings and logs in %APPDATA%\com.poelite.overlay are kept), and starts it again.
#>
param([switch]$SkipChecks)

# Native tools print progress on stderr; judge them by $LASTEXITCODE.
$ErrorActionPreference = "Continue"

$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$keyPath = Join-Path $env:USERPROFILE ".tauri\poe-lite-overlay.key"
if (-not (Test-Path $keyPath)) { throw "Updater signing key not found: $keyPath" }
$version = ((Get-Content "src-tauri\tauri.conf.json" -Raw) | ConvertFrom-Json).version
$commit = (git rev-parse --short HEAD) 2>$null
$dirty = if (git status --porcelain) { " + uncommitted changes" } else { "" }
Write-Host "== local build of $version ($commit$dirty)"

if (-not $SkipChecks) {
  Write-Host "== checks"
  npx tsc --noEmit; if ($LASTEXITCODE) { throw "type check failed" }
  npx vitest run; if ($LASTEXITCODE) { throw "tests failed" }
}

Write-Host "== build"
$env:TAURI_SIGNING_PRIVATE_KEY = [IO.File]::ReadAllText($keyPath)
try {
  npx tauri build; if ($LASTEXITCODE) { throw "build failed" }
} finally {
  Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue
}
$installer = Get-ChildItem "src-tauri\target\release\bundle\nsis" -Filter "*_${version}_x64-setup.exe" | Select-Object -First 1
if (-not $installer) { throw "installer for $version not found" }

Write-Host "== install"
Get-Process poe-lite-overlay -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 500
$p = Start-Process $installer.FullName -ArgumentList "/S" -Wait -PassThru
if ($p.ExitCode) { throw "installer exited with $($p.ExitCode)" }

$exe = Join-Path $env:LOCALAPPDATA "PoE Lite Overlay\poe-lite-overlay.exe"
if (-not (Get-Process poe-lite-overlay -ErrorAction SilentlyContinue)) { Start-Process $exe }
Write-Host "== installed $version ($commit$dirty) at $exe"
