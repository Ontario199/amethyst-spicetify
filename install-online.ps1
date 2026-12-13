$ErrorActionPreference = 'Stop'

# A second setup launched from the same terminal can inherit the pre-install PATH.
$originalPath = $env:Path
function Update-SetupPath {
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $env:Path = (@($originalPath, $userPath, $machinePath) | Where-Object { $_ }) -join ';'
}

function Find-Spicetify {
  $command = Get-Command spicetify -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($command) { return $command.Source }

  $localExe = Join-Path $env:LOCALAPPDATA 'spicetify\spicetify.exe'
  if (Test-Path -LiteralPath $localExe -PathType Leaf) { return $localExe }

  # WinGet's portable package can exist even when its command link is missing.
  $roots = @(
    (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet')
    (Join-Path $env:ProgramFiles 'WinGet')
    if ($env:ProgramW6432 -and $env:ProgramW6432 -ne $env:ProgramFiles) { Join-Path $env:ProgramW6432 'WinGet' }
  )
  foreach ($root in $roots) {
    $link = Join-Path $root 'Links\spicetify.exe'
    if (Test-Path -LiteralPath $link -PathType Leaf) { return $link }
    $packages = Get-ChildItem -LiteralPath (Join-Path $root 'Packages') -Directory -Filter 'Spicetify.Spicetify_*' -ErrorAction SilentlyContinue
    foreach ($package in $packages) {
      $exe = Get-ChildItem -LiteralPath $package.FullName -File -Filter 'spicetify.exe' -Recurse -Depth 1 -ErrorAction SilentlyContinue |
        Select-Object -First 1
      if ($exe) { return $exe.FullName }
    }
  }
}

function Install-Dependency([string]$PackageId) {
  $winget = Get-Command winget.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $winget) {
    throw "WinGet is needed to install $PackageId. Install Microsoft App Installer or install the missing app and run Amethyst Setup again."
  }

  Write-Host "Installing $PackageId..."
  & $winget.Source install --id $PackageId --exact --source winget --no-upgrade --accept-source-agreements
  $code = $LASTEXITCODE
  if ($code -eq -1978335135) {
    # APPINSTALLER_CLI_ERROR_PACKAGE_ALREADY_INSTALLED (0x8A150061).
    # The caller still has to locate the application before continuing.
    Write-Host "$PackageId is already installed. Checking its location..."
  } elseif ($code -ne 0) {
    throw "WinGet could not install $PackageId (exit $code)."
  }
}

function Find-Spotify([hashtable]$Settings) {
  @(
    if ($Settings.spotify_path) { Join-Path $Settings.spotify_path 'Spotify.exe' }
    (Join-Path $env:APPDATA 'Spotify\Spotify.exe')
    (Join-Path $env:LOCALAPPDATA 'Spotify\Spotify.exe')
  ) | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
}

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
try {
  $principal = [Security.Principal.WindowsPrincipal]::new($identity)
  if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Open PowerShell or run Install-Amethyst.cmd as your normal user. Spicetify requires a non-elevated session.'
  }
} finally {
  $identity.Dispose()
}

$spotifySettings = @{}
Update-SetupPath
$spicetify = Find-Spicetify
if ($spicetify) {
  $configPath = ([string](& $spicetify -c 2>$null | Select-Object -Last 1)).Trim()
  if ($LASTEXITCODE -eq 0 -and $configPath -and (Test-Path -LiteralPath $configPath -PathType Leaf)) {
    foreach ($line in (Get-Content -LiteralPath $configPath -Encoding UTF8)) {
      if ($line -match '^\s*(spotify_path|prefs_path)\s*=\s*(.+?)\s*$') {
        $spotifySettings[$Matches[1]] = $Matches[2].Trim()
      }
    }
  }
}

$spotify = Find-Spotify $spotifySettings
$storeSpotify = $null
if (-not $spotify -or $spotify -like '*SpotifyAB.SpotifyMusic*') {
  $storeSpotify = Get-AppxPackage -Name 'SpotifyAB.SpotifyMusic' -ErrorAction SilentlyContinue | Select-Object -First 1
}
$freshSpotify = -not ($spotify -or $storeSpotify)
if ($freshSpotify) {
  Install-Dependency 'Spotify.Spotify'
  $spotify = Find-Spotify $spotifySettings
  if (-not $spotify) { throw 'WinGet finished, but Amethyst could not find Spotify. Open Spotify once and run Amethyst Setup again.' }
}

if (-not $spicetify) {
  Install-Dependency 'Spicetify.Spicetify'
  Update-SetupPath
  $spicetify = Find-Spicetify
  if (-not $spicetify) { throw 'WinGet reports Spicetify installed, but spicetify.exe was not found. Check the Spicetify installation and add its folder to PATH before retrying.' }
}
$env:Path = "$(Split-Path -Parent $spicetify);$env:Path"

$prefsPaths = @(
  if ($spotifySettings.prefs_path) { $spotifySettings.prefs_path }
  (Join-Path $env:APPDATA 'Spotify\prefs')
  (Join-Path $env:LOCALAPPDATA 'Spotify\prefs')
  if ($storeSpotify) {
    $storeData = Join-Path $env:LOCALAPPDATA "Packages\$($storeSpotify.PackageFamilyName)"
    (Join-Path $storeData 'LocalState\Spotify\prefs')
    (Join-Path $storeData 'LocalCache\Roaming\Spotify\prefs')
  }
)
if ($freshSpotify -or -not ($prefsPaths | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf })) {
  if (-not (Get-Process -Name Spotify -ErrorAction SilentlyContinue)) {
    if ($storeSpotify) { Start-Process 'spotify:' }
    else { Start-Process -FilePath $spotify }
  }
  Write-Host 'Sign in to Spotify and leave it open for at least 60 seconds.'
  [void](Read-Host 'Press Enter here when Spotify is ready')
  if (-not ($prefsPaths | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf })) {
    throw 'Spotify has not created its prefs file yet. Leave Spotify open after signing in, then run Amethyst Setup again.'
  }
}

$repository = 'Ontario199/amethyst-spicetify'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$release = Invoke-RestMethod -Uri "https://api.github.com/repos/$repository/releases/latest" -Headers @{ 'User-Agent' = 'Amethyst-Setup' } -TimeoutSec 30
$asset = $release.assets | Where-Object { $_.name -eq 'Amethyst-Windows.zip' -and $_.state -eq 'uploaded' } | Select-Object -First 1
$digest = [regex]::Match([string]$asset.digest, '^sha256:([a-fA-F0-9]{64})$')
if (-not $digest.Success) {
  throw 'The latest Amethyst release is missing a verifiable Windows archive. Please try again later.'
}
$expectedHash = $digest.Groups[1].Value

$tempRoot = [IO.Path]::GetTempPath()
$staging = Join-Path $tempRoot ('Amethyst-Setup-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $staging | Out-Null
try {
  $archive = Join-Path $staging 'Amethyst-Windows.zip'
  $package = Join-Path $staging 'package'
  Write-Host "Downloading Amethyst $($release.tag_name)..."
  Invoke-WebRequest -UseBasicParsing -Uri $asset.browser_download_url -OutFile $archive -TimeoutSec 90
  if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expectedHash) {
    throw 'The Amethyst archive did not match its published checksum. Please run Amethyst Setup again.'
  }
  Expand-Archive -LiteralPath $archive -DestinationPath $package

  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $package 'install.ps1')
  if ($LASTEXITCODE -ne 0) { throw "Amethyst installation failed (exit $LASTEXITCODE). See the installer output above." }
} finally {
  $resolvedStaging = (Resolve-Path -LiteralPath $staging).Path
  $resolvedRoot = (Resolve-Path -LiteralPath $tempRoot).Path.TrimEnd('\')
  if ((Split-Path -Parent $resolvedStaging) -eq $resolvedRoot) {
    Remove-Item -LiteralPath $resolvedStaging -Recurse -Force -ErrorAction SilentlyContinue
  }
}

$channelUrl = 'https://t.me/QTunnel_news'
try {
  Start-Process -FilePath $channelUrl
} catch {
  Write-Warning "Could not open the Telegram channel. Open it at $channelUrl"
}
