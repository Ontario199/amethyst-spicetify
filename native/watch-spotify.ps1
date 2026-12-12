param(
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

$logDir = Join-Path $env:LOCALAPPDATA 'AmethystConverter'
$logFile = Join-Path $logDir 'reapply.log'
function Write-Log([string]$Message) {
  $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
  $line = "[$stamp] $Message"
  if ($DryRun) {
    Write-Host $line
    return
  }
  New-Item -ItemType Directory -Force -Path $logDir | Out-Null
  Add-Content -LiteralPath $logFile -Encoding UTF8 -Value $line
}

$spicetify = (Get-Command spicetify -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $spicetify) {
  $spicetify = Join-Path $env:LOCALAPPDATA 'spicetify\spicetify.exe'
}
if (-not (Test-Path -LiteralPath $spicetify -PathType Leaf)) {
  Write-Log 'Spicetify not found; skipping.'
  exit 0
}

$configPath = ([string](& $spicetify path -c 2>$null | Select-Object -Last 1)).Trim()
if (-not $configPath -or -not (Test-Path -LiteralPath $configPath -PathType Leaf)) {
  Write-Log 'Spicetify config not found; skipping.'
  exit 0
}

$ini = Get-Content -LiteralPath $configPath -Raw
$section = ''
$currentTheme = ''
$spotifyPath = ''
$backupVersion = ''
foreach ($rawLine in ($ini -split '\r?\n')) {
  $line = $rawLine.Trim()
  if (-not $line -or $line.StartsWith(';')) { continue }
  if ($line -match '^\[(.+)\]$') {
    $section = $Matches[1].Trim()
    continue
  }
  if ($line -match '^([^=]+)=(.*)$') {
    $key = $Matches[1].Trim()
    $val = $Matches[2].Trim()
    if ($section -eq 'Setting' -and $key -eq 'current_theme') { $currentTheme = $val }
    if ($section -eq 'Setting' -and $key -eq 'spotify_path') { $spotifyPath = $val }
    if ($section -eq 'Backup' -and $key -eq 'version') { $backupVersion = $val }
  }
}

if ($currentTheme -ne 'Amethyst') {
  Write-Log "Active theme is '$currentTheme', not Amethyst; skipping."
  exit 0
}

if (-not $backupVersion) {
  Write-Log 'No Spicetify backup version recorded (possibly restored manually); skipping.'
  exit 0
}

if (-not $spotifyPath) {
  $spotifyPath = Join-Path $env:APPDATA 'Spotify'
}
$spotifyExe = Join-Path $spotifyPath 'Spotify.exe'
if (-not (Test-Path -LiteralPath $spotifyExe -PathType Leaf)) {
  Write-Log "Spotify.exe not found at $spotifyExe; skipping."
  exit 0
}

$installedVersion = (Get-Item -LiteralPath $spotifyExe).VersionInfo.FileVersion
if (-not $installedVersion) {
  Write-Log 'Could not read Spotify version; skipping.'
  exit 0
}
function Get-CoreVersion([string]$Version) {
  if ($Version -match '^(\d+\.\d+\.\d+\.\d+)') { return $Matches[1] }
  return ($Version -split '\s')[0].Trim()
}

$installedCore = Get-CoreVersion $installedVersion
$backupCore = Get-CoreVersion $backupVersion
$xpuiSpa = Join-Path $spotifyPath 'Apps\xpui.spa'
$hasUnpatchedBundle = Test-Path -LiteralPath $xpuiSpa -PathType Leaf

if ($installedCore -eq $backupCore -and -not $hasUnpatchedBundle) {
  if ($DryRun) {
    Write-Log "Spotify $installedCore matches backup $backupVersion and Apps\xpui is patched; no reapply needed."
  }
  exit 0
}

$spotifyRunning = Get-Process -Name 'Spotify' -ErrorAction SilentlyContinue
if ($spotifyRunning) {
  Write-Log "Spotify update detected ($backupCore -> $installedCore, unpatchedBundle=$hasUnpatchedBundle), waiting until Spotify closes."
  exit 0
}

if ($DryRun) {
  Write-Log "DryRun: would run 'spicetify backup apply --no-restart' ($backupCore -> $installedCore, unpatchedBundle=$hasUnpatchedBundle)."
  exit 0
}

Write-Log "Detected Spotify update ($backupCore -> $installedCore); running spicetify backup apply..."
$output = & $spicetify backup apply --no-restart 2>&1
if ($LASTEXITCODE -eq 0) {
  Write-Log "Reapplied Amethyst cleanly for Spotify $installedCore."
} else {
  $snippet = (($output | ForEach-Object { [string]$_ }) -join ' ').Trim()
  if ($snippet.Length -gt 240) { $snippet = $snippet.Substring(0, 240) + '...' }
  Write-Log "Reapply failed (exit $LASTEXITCODE): $snippet"
}
