<#
.SYNOPSIS
    Install Google Flow Studio v2.0.0 plugin (MCP + gflow CLI) and diffusion-video-maker skill on Windows.
.DESCRIPTION
    Copies plugin/ into ~/.gemini/config/plugins/google-flow, installs production Node.js dependencies,
    links the global `gflow` CLI command, and installs skill/ into ~/.gemini/config/skills/diffusion-video-maker.
#>
[CmdletBinding()]
param(
    [string]$ConfigRoot = (Join-Path $HOME ".gemini\config"),
    [switch]$SkipNpmInstall,
    [switch]$SkipNpmLink
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$PluginSrc = Join-Path $RepoRoot "plugin"
$SkillSrc = Join-Path $RepoRoot "skill"

$PluginDst = Join-Path $ConfigRoot "plugins\google-flow"
$SkillDst = Join-Path $ConfigRoot "skills\diffusion-video-maker"

Write-Host "==> AGY Google Flow Studio v2.0.0 Installer (Windows)" -ForegroundColor Cyan
Write-Host "    Target config root: $ConfigRoot"

if (-not (Test-Path $PluginSrc)) { throw "Missing plugin/ directory at $PluginSrc" }
if (-not (Test-Path $SkillSrc))  { throw "Missing skill/ directory at $SkillSrc" }

# 1. Check prerequisites
foreach ($bin in @("node", "npm")) {
    if (-not (Get-Command $bin -ErrorAction SilentlyContinue)) {
        throw "Required tool '$bin' not found on PATH. Please install Node.js 20+ first."
    }
}
$nodeVer = (node -v).Trim()
Write-Host "[OK] Node.js $nodeVer" -ForegroundColor Green

foreach ($opt in @("python", "ffmpeg", "ffprobe")) {
    if (Get-Command $opt -ErrorAction SilentlyContinue) {
        Write-Host "[OK] $opt detected" -ForegroundColor Green
    } else {
        Write-Host "[WARN] '$opt' not found on PATH (needed for video_kit.py QA/roughcut/XML)." -ForegroundColor Yellow
    }
}

# 2. Copy plugin/ cleanly (preserving existing node_modules if SkipNpmInstall)
New-Item -ItemType Directory -Path $PluginDst -Force | Out-Null
Get-ChildItem -Path $PluginSrc -Force | Where-Object { $_.Name -notin @("node_modules", ".git") } | ForEach-Object {
    Copy-Item -Path $_.FullName -Destination $PluginDst -Recurse -Force
}
Write-Host "[OK] Installed plugin -> $PluginDst" -ForegroundColor Green

# 3. Copy skill/ cleanly
New-Item -ItemType Directory -Path $SkillDst -Force | Out-Null
Get-ChildItem -Path $SkillSrc -Force | Where-Object { $_.Name -ne "__pycache__" } | ForEach-Object {
    Copy-Item -Path $_.FullName -Destination $SkillDst -Recurse -Force
}
Write-Host "[OK] Installed diffusion-video-maker skill -> $SkillDst" -ForegroundColor Green

# 4. Install Node dependencies & link gflow CLI
Push-Location $PluginDst
try {
    if (-not $SkipNpmInstall) {
        Write-Host "==> Installing plugin Node.js dependencies..."
        npm install --omit=dev --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE" }
    }
    if (-not $SkipNpmLink) {
        Write-Host "==> Linking global 'gflow' CLI..."
        npm link
        if ($LASTEXITCODE -ne 0) {
            Write-Host "[WARN] 'npm link' returned exit code $LASTEXITCODE. You can still invoke: node `"$PluginDst\cli\gflow.mjs`"" -ForegroundColor Yellow
        }
    }
} finally {
    Pop-Location
}

Write-Host ""
Write-Host "Installation complete!" -ForegroundColor Green
Write-Host "Next steps:"
Write-Host "  1. Run 'gflow doctor' to verify Chrome, proxy, and reCAPTCHA reachability."
Write-Host "  2. Run 'gflow login' once to sign in to Google Flow in a persistent local Chrome profile."
Write-Host "  3. Restart Antigravity to load the updated google-flow_studio MCP server and skill."
Write-Host "  4. For video_kit.py: ensure Python 3.10+, Pillow ('pip install Pillow'), and ffmpeg/ffprobe are on PATH."
