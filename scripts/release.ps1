<#
.SYNOPSIS
  Builds a signed release of PoE Lite Overlay and (with -Publish) uploads it to GitHub.

.EXAMPLE
  .\scripts\release.ps1 -Version 0.2.1 -Notes "Fix blueprint prices"
  .\scripts\release.ps1 -Version 0.2.1 -Notes "Fix blueprint prices" -Publish

.DESCRIPTION
  1. Sets the version in package.json, src-tauri/Cargo.toml and src-tauri/tauri.conf.json.
  2. Runs the type check and tests.
  3. Builds the NSIS installer and signs it for the updater with the private key at
     %USERPROFILE%\.tauri\poe-lite-overlay.key (never commit or share that file:
     whoever has it can push updates to every installed copy; if it is lost, existing
     installs can no longer auto-update).
  4. Writes release\<version>\ with the installer, its .sig and latest.json.
  5. With -Publish: commits the version change, tags v<version>, pushes, and creates the
     GitHub release with those files. The app's updater reads
     https://github.com/<repo>/releases/latest/download/latest.json.
#>
param(
  [Parameter(Mandatory = $true)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
  [string]$Notes = "",
  [string]$Repo = "zyser007/poe-lite-overlay",
  [switch]$Publish
)

# Native tools (npx, git, gh) print progress on stderr, which Windows PowerShell turns into
# errors under "Stop". Judge them by $LASTEXITCODE instead; cmdlets use -ErrorAction Stop.
$ErrorActionPreference = "Continue"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$keyPath = Join-Path $env:USERPROFILE ".tauri\poe-lite-overlay.key"
if (-not (Test-Path $keyPath)) { throw "Updater signing key not found: $keyPath" }

function Set-Version([string]$path, [string]$pattern, [string]$replacement) {
  $text = [IO.File]::ReadAllText($path)
  $new = [regex]::Replace($text, $pattern, $replacement, 1)
  if ($new -eq $text -and $text -notmatch [regex]::Escape($Version)) { throw "Version not found in $path" }
  [IO.File]::WriteAllText($path, $new, (New-Object Text.UTF8Encoding($false)))
}

Write-Host "== version $Version"
Set-Version "package.json" '"version":\s*"[^"]+"' "`"version`": `"$Version`""
Set-Version "src-tauri\Cargo.toml" '(?m)^version = "[^"]+"' "version = `"$Version`""
Set-Version "src-tauri\tauri.conf.json" '"version":\s*"[^"]+"' "`"version`": `"$Version`""

Write-Host "== checks"
npx tsc --noEmit; if ($LASTEXITCODE) { throw "type check failed" }
npx vitest run; if ($LASTEXITCODE) { throw "tests failed" }

Write-Host "== build"
$env:TAURI_SIGNING_PRIVATE_KEY = [IO.File]::ReadAllText($keyPath)
try {
  npx tauri build; if ($LASTEXITCODE) { throw "build failed" }
} finally {
  Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue
}

$nsis = "src-tauri\target\release\bundle\nsis"
$built = Get-ChildItem $nsis -Filter "*_${Version}_x64-setup.exe" | Select-Object -First 1
if (-not $built) { throw "installer for $Version not found in $nsis" }
$out = Join-Path $root "release\$Version"
New-Item -ItemType Directory -Force $out -ErrorAction Stop | Out-Null
# No spaces in the uploaded name, so the download URL needs no escaping.
$fileName = "PoE-Lite-Overlay_${Version}_x64-setup.exe"
Copy-Item $built.FullName (Join-Path $out $fileName) -Force -ErrorAction Stop
$signature = [IO.File]::ReadAllText("$($built.FullName).sig").Trim()
Copy-Item "$($built.FullName).sig" (Join-Path $out "$fileName.sig") -Force -ErrorAction Stop

$latest = [ordered]@{
  version   = $Version
  notes     = $Notes
  pub_date  = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  platforms = [ordered]@{
    "windows-x86_64" = [ordered]@{
      signature = $signature
      url       = "https://github.com/$Repo/releases/download/v$Version/$fileName"
    }
  }
}
[IO.File]::WriteAllText((Join-Path $out "latest.json"), ($latest | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding($false)))
Write-Host "== built: $out"
Get-ChildItem $out | Format-Table Name, Length -AutoSize

if (-not $Publish) {
  Write-Host "Not published (run again with -Publish to upload to GitHub)."
  return
}

Write-Host "== publish v$Version to $Repo"
git add package.json package-lock.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json
git commit -m "Release v$Version"; if ($LASTEXITCODE) { throw "git commit failed" }
git tag "v$Version"; if ($LASTEXITCODE) { throw "git tag failed" }
git push origin HEAD --tags; if ($LASTEXITCODE) { throw "git push failed" }
# Notes go through a file: Windows PowerShell mangles quotes in native arguments.
$notesFile = Join-Path $out "notes.md"
$notesText = if ($Notes) { $Notes } else { "v$Version" }
[IO.File]::WriteAllText($notesFile, $notesText, (New-Object Text.UTF8Encoding($false)))
gh release create "v$Version" --repo $Repo --title "v$Version" --notes-file $notesFile `
  (Join-Path $out $fileName) (Join-Path $out "$fileName.sig") (Join-Path $out "latest.json")
if ($LASTEXITCODE) { throw "gh release create failed" }
Write-Host "== done: https://github.com/$Repo/releases/tag/v$Version"
