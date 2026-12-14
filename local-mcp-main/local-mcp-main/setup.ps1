# One-command setup for native Windows (PowerShell 5+).
#   .\setup.cmd              (double-click or run from cmd/PowerShell; bypasses execution policy)
#   .\setup.ps1 --yes        accept all defaults
#   .\setup.ps1 --no-start   configure only
# Ensures Node.js >= 20.12 is available (installs it with winget if possible),
# then runs the interactive wizard in scripts/setup.mjs.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$MinVersion = [Version]'20.12.0'

function Write-Ok($m)   { Write-Host "  [ok] $m" -ForegroundColor Green }
function Write-Warn($m) { Write-Host "  [!]  $m" -ForegroundColor Yellow }
function Fail($m)       { Write-Host "  [x]  $m" -ForegroundColor Red; exit 1 }

function Get-NodeVersion {
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) { return $null }
    try { return [Version]((& node -p "process.versions.node") -replace '[^0-9.]', '') } catch { return $null }
}

function Update-PathFromRegistry {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = "$machine;$user"
}

Write-Host "local-mcp-server bootstrap (Windows $([Environment]::OSVersion.Version))" -ForegroundColor Cyan

$v = Get-NodeVersion
if ($v -and $v -ge $MinVersion) {
    Write-Ok "Node.js v$v found"
} else {
    if ($v) { Write-Warn "Node.js v$v is too old (need >= $MinVersion)." } else { Write-Warn 'Node.js is not installed.' }
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        $a = Read-Host '  Install Node.js LTS with winget (may show a Windows admin prompt)? [Y/n]'
        if ($a -and $a -notmatch '^[Yy]') { Fail "Install Node.js >= $MinVersion from https://nodejs.org then re-run setup.cmd" }
        winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
        Update-PathFromRegistry
        $v = Get-NodeVersion
        if (-not $v -or $v -lt $MinVersion) {
            Fail 'Node.js was installed but is not visible yet. Close this window, open a new one and run setup.cmd again.'
        }
        Write-Ok "Node.js v$v installed"
    } else {
        Fail "winget is not available. Download and install Node.js LTS from https://nodejs.org (the .msi), then re-run setup.cmd"
    }
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { Fail 'npm not found. Reinstall Node.js from https://nodejs.org' }

& node scripts/setup.mjs @args
exit $LASTEXITCODE
