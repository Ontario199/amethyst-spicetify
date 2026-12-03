param([switch]$NoRestart)

$ErrorActionPreference = 'Stop'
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

$configPath = ([string](& $spicetify path -c | Select-Object -Last 1)).Trim()
if ($LASTEXITCODE -ne 0 -or -not $configPath -or -not (Test-Path -LiteralPath $configPath -PathType Leaf)) {
  throw 'Spicetify could not locate its configuration. Launch Spotify and run Spicetify once.'
}
$themeDir = Join-Path (Split-Path -Parent $configPath) 'Themes\Amethyst'
$assetFolder = 'assets\amethyst-converter'
$required = @('color.ini', 'theme.js', 'user.css', "$assetFolder\worker.js")
$coreHashes = [ordered]@{
  'ffmpeg-core.js' = 'B266AB5B952555881DD6310663986994A182ACB2B7FF25CF10A25F7A37AC2B21'
  'ffmpeg-core.wasm' = '9F57947A5BD530D8F00C5B3F2CB2A3492FAA7E5D823315342D6A8656D0A6B7B7'
}

function Test-Asset([string]$Path, [string]$Hash) {
  (Test-Path -LiteralPath $Path -PathType Leaf) -and (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -eq $Hash
}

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
  $staging = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('Amethyst-' + [guid]::NewGuid().ToString('N')))
  $incoming = [ordered]@{}
  foreach ($file in $required) {
    $item = Join-Path $PSScriptRoot $file
    if (-not (Test-Path -LiteralPath $item -PathType Leaf)) {
      throw "Missing $file. Extract the complete Amethyst archive before running the installer."
    }
    $incoming[$file] = $item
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

if (-not $NoRestart) {
  $restarted = Invoke-Spicetify @('restart')
  if ($restarted.Failed) { throw 'Amethyst is installed. Restart Spotify to load it.' }
}
Write-Host 'Amethyst is installed.'
