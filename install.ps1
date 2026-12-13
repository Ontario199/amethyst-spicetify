param(
  [switch]$NoRestart,
  [switch]$EnableAudio,
  [switch]$SkipAudioSetup,
  [switch]$EnableAutoReapply,
  [switch]$DisableAutoReapply
)

$ErrorActionPreference = 'Stop'
if ($EnableAudio -and $SkipAudioSetup) { throw 'Choose either -EnableAudio or -SkipAudioSetup.' }
$spicetify = (Get-Command spicetify -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $spicetify) {
  $spicetify = Join-Path $env:LOCALAPPDATA 'spicetify\spicetify.exe'
}
if (-not (Test-Path -LiteralPath $spicetify -PathType Leaf)) {
  throw 'Install Spicetify first: https://spicetify.app/docs/getting-started'
}

function Invoke-Spicetify([string[]]$Arguments) {
  $ErrorActionPreference = 'Continue'
  $output = & $spicetify @Arguments 2>&1
  $exitCode = $LASTEXITCODE
  $lines = foreach ($line in $output) {
    if ($line -is [System.Management.Automation.ErrorRecord]) { $line.Exception.Message }
    else { [string]$line }
  }
  $message = ($lines -join "`n") -replace '\x1b\[[0-?]*[ -/]*[@-~]', ''
  Write-Host $message
  [pscustomobject]@{
    Failed = $exitCode -ne 0 -or $message -match '(?im)^\s*(error|fatal)\s'
    Message = $message
  }
}

$assetFolder = 'assets\amethyst-converter'
$required = @('color.ini', 'theme.js', 'user.css', "$assetFolder\worker.js")
$coreHashes = [ordered]@{
  'ffmpeg-core.js' = 'B266AB5B952555881DD6310663986994A182ACB2B7FF25CF10A25F7A37AC2B21'
  'ffmpeg-core.wasm' = '9F57947A5BD530D8F00C5B3F2CB2A3492FAA7E5D823315342D6A8656D0A6B7B7'
}

function Test-Asset([string]$Path, [string]$Hash) {
  (Test-Path -LiteralPath $Path -PathType Leaf) -and (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -eq $Hash
}

function Request-LiveAudio {
  if ($SkipAudioSetup) { return $false }
  if ($EnableAudio) { return $true }
  if ($NoRestart -or -not [Environment]::UserInteractive -or [Console]::IsInputRedirected) { return $false }
  $launcher = Join-Path ([Environment]::GetFolderPath('Startup')) 'Amethyst Video Converter.vbs'
  if (Test-Path -LiteralPath $launcher -PathType Leaf) { return $true }
  Write-Host 'Live cover glow and music backgrounds can use your Windows audio output (all apps).'
  Write-Host 'Analysis runs locally. No microphone or recordings. The helper starts at sign-in.'
  Write-Host 'Setup will install Node.js LTS with WinGet if needed.'
  $answer = Read-Host 'Enable live audio and automatic startup? [y/N]'
  return ($answer -match '^\s*(y|yes|\u0434|\u0434\u0430)\s*$')
}

$setupAudio = Request-LiveAudio
$audioFailure = $null
$mutex = [Threading.Mutex]::new($false, 'Local\AmethystThemeInstall')
try {
  $locked = $mutex.WaitOne(0)
} catch [Threading.AbandonedMutexException] {
  $locked = $true
}
if (-not $locked) {
  $mutex.Dispose()
  throw 'Another Amethyst installation is running.'
}

$staging = $null
$installed = @()
$savedConfig = $null
try {
  $configPath = ([string](& $spicetify path -c | Select-Object -Last 1)).Trim()
  if ($LASTEXITCODE -ne 0 -or -not $configPath) {
    throw 'Spicetify could not report its configuration path.'
  }
  if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) {
    Write-Host 'Initializing Spicetify configuration...'
    $initialized = Invoke-Spicetify @('config', 'current_theme')
    if ($initialized.Failed -or -not (Test-Path -LiteralPath $configPath -PathType Leaf)) {
      throw "Spicetify could not create its configuration at $configPath."
    }
  }
  $themeDir = Join-Path (Split-Path -Parent $configPath) 'Themes\Amethyst'

  $staging = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('Amethyst-' + [guid]::NewGuid().ToString('N')))
  $incoming = [ordered]@{}
  foreach ($file in $required) {
    $item = Join-Path $PSScriptRoot $file
    if (-not (Test-Path -LiteralPath $item -PathType Leaf)) {
      throw "Missing $file. Extract the complete Amethyst archive before running the installer."
    }
    $incoming[$file] = $item
  }
  $scenesFile = Join-Path $PSScriptRoot 'scenes.js'
  if (Test-Path -LiteralPath $scenesFile -PathType Leaf) {
    $bundledTheme = Join-Path $staging.FullName 'theme.js'
    $utf8NoBom = [Text.UTF8Encoding]::new($false)
    $combined = [IO.File]::ReadAllText($scenesFile, $utf8NoBom) + "`n"
    # QAdBlock (ad blocker) ships inside the theme bundle; theme.js adds its control panel.
    $adblockFile = Join-Path $PSScriptRoot 'qadblock.js'
    if (Test-Path -LiteralPath $adblockFile -PathType Leaf) {
      $combined += [IO.File]::ReadAllText($adblockFile, $utf8NoBom) + "`n"
    }
    $combined += [IO.File]::ReadAllText($incoming['theme.js'], $utf8NoBom)
    [IO.File]::WriteAllText($bundledTheme, $combined, $utf8NoBom)
    $incoming['theme.js'] = $bundledTheme
  }

  $download = @()
  foreach ($name in $coreHashes.Keys) {
    $file = "$assetFolder\$name"
    if (Test-Asset (Join-Path $themeDir $file) $coreHashes[$name]) { continue }
    $item = Join-Path $PSScriptRoot $file
    if (Test-Asset $item $coreHashes[$name]) {
      $incoming[$file] = $item
    } else {
      $download += $name
    }
  }
  if ($download.Count) {
    $tar = Get-Command tar.exe -CommandType Application
    $archive = Join-Path $staging.FullName 'ffmpeg-core.tgz'
    $integrity = 'dzNplnn2Nxle2c2i2rrDhqcB19q9cglCkWnoMTDN9Q9l3PvdjZWd1HfSPjCNWc/p8Q3CT+Es9fWOR0UhAeYQZA=='
    Write-Host 'Downloading the video converter from npm...'
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -Uri 'https://registry.npmjs.org/@ffmpeg/core/-/core-0.12.10.tgz' -OutFile $archive -TimeoutSec 120
    $expectedHash = [BitConverter]::ToString([Convert]::FromBase64String($integrity)).Replace('-', '')
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA512).Hash -ne $expectedHash) {
      throw 'The downloaded FFmpeg archive did not match its published checksum.'
    }
    $entries = $download | ForEach-Object { "package/dist/umd/$_" }
    & $tar.Source -xzf $archive -C $staging.FullName @entries
    if ($LASTEXITCODE -ne 0) { throw 'Could not extract FFmpeg from the npm archive.' }
    foreach ($name in $download) {
      $item = Join-Path $staging.FullName "package\dist\umd\$name"
      if (-not (Test-Asset $item $coreHashes[$name])) { throw "Invalid FFmpeg asset: $name" }
      $incoming["$assetFolder\$name"] = $item
    }
  }

  # Include the per-user connection file in the same apply as the new theme.
  if ($setupAudio) {
    try {
      $helperAssets = Join-Path $staging.FullName 'helper'
      & (Join-Path $PSScriptRoot 'native\install.ps1') -SetupAudio -EnableStartup -AssetDir $helperAssets
      $incoming["$assetFolder\native.json"] = Join-Path $helperAssets 'native.json'
    } catch {
      $audioFailure = $_.Exception.Message
      Write-Warning "Live audio setup failed: $audioFailure"
    }
  }
  $savedConfig = [IO.File]::ReadAllBytes($configPath)
  $previous = Join-Path $staging.FullName 'previous'
  foreach ($file in $incoming.Keys) {
    $destination = Join-Path $themeDir $file
    $backup = $null
    if (Test-Path -LiteralPath $destination -PathType Leaf) {
      $backup = Join-Path $previous $file
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backup) | Out-Null
      Copy-Item -LiteralPath $destination -Destination $backup -Force
    }
    $installed += [pscustomobject]@{ Destination = $destination; Backup = $backup }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destination) | Out-Null
    Copy-Item -LiteralPath $incoming[$file] -Destination $destination -Force
  }

  $configured = Invoke-Spicetify @('config', 'current_theme', 'Amethyst', 'color_scheme', 'Amethyst',
    'inject_css', '1', 'inject_theme_js', '1', 'replace_colors', '1', 'overwrite_assets', '1')
  if ($configured.Failed) { throw 'Spicetify could not set the Amethyst theme.' }
  # An older standalone QAdBlock extension would only duplicate the bundled one: drop it from the config.
  $configText = [IO.File]::ReadAllText($configPath)
  if ($configText -match '(?m)^extensions\s*=.*\bqadblock\.js\b') {
    [void](Invoke-Spicetify @('config', 'extensions', 'qadblock.js-'))
  }
  $applied = Invoke-Spicetify @('apply', '--no-restart')
  if ($applied.Failed -and $applied.Message -match '\bbackup\b') {
    $applied = Invoke-Spicetify @('backup', 'apply', '--no-restart')
  }
  if ($applied.Failed) { throw 'Spicetify could not apply the Amethyst theme.' }
} catch {
  foreach ($file in $installed) {
    if ($file.Backup) {
      Copy-Item -LiteralPath $file.Backup -Destination $file.Destination -Force
    } elseif (Test-Path -LiteralPath $file.Destination -PathType Leaf) {
      Remove-Item -LiteralPath $file.Destination
    }
  }
  if ($savedConfig) { [IO.File]::WriteAllBytes($configPath, $savedConfig) }
  throw
} finally {
  if ($staging) { Remove-Item -LiteralPath $staging.FullName -Recurse -Force -ErrorAction SilentlyContinue }
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}

if ($EnableAutoReapply -and $DisableAutoReapply) {
  throw 'Use either -EnableAutoReapply or -DisableAutoReapply, not both.'
}

$watcherTaskName = 'AmethystSpicetifyAutoReapply'
$watcherDest = Join-Path $env:LOCALAPPDATA 'AmethystConverter\watch-spotify.ps1'
if ($DisableAutoReapply) {
  & schtasks.exe /Delete /F /TN $watcherTaskName 2>$null | Out-Null
  if (Test-Path -LiteralPath $watcherDest -PathType Leaf) {
    Remove-Item -LiteralPath $watcherDest -Force -ErrorAction SilentlyContinue
  }
  Write-Host 'Auto-reapply watcher disabled.'
} elseif ($EnableAutoReapply) {
  $watcherSrc = Join-Path $PSScriptRoot 'native\watch-spotify.ps1'
  if (-not (Test-Path -LiteralPath $watcherSrc -PathType Leaf)) {
    throw 'Missing native\watch-spotify.ps1.'
  }
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $watcherDest) | Out-Null
  Copy-Item -LiteralPath $watcherSrc -Destination $watcherDest -Force
  $taskCmd = "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$watcherDest`""
  & schtasks.exe /Create /F /SC MINUTE /MO 10 /TN $watcherTaskName /TR $taskCmd | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not register the auto-reapply scheduled task.' }
  Write-Host 'Auto-reapply watcher enabled (checks every 10 minutes when Spotify is closed).'
}

if (-not $NoRestart) {
  $restarted = Invoke-Spicetify @('restart')
  if ($restarted.Failed) { throw 'Amethyst is installed. Restart Spotify to load it.' }
}
Write-Host 'Amethyst is installed.'
if ($audioFailure) {
  Write-Warning "Live audio was not configured. $audioFailure"
  Write-Warning 'Spotify track analysis will be used where available. Run setup again to retry live audio.'
} elseif ($setupAudio) {
  Write-Host 'Live audio is configured. Play a track and check Ctrl+Alt+W > Scenes > Audio for WASAPI Live.'
}
