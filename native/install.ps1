param(
  [string]$FFmpeg = '',
  [switch]$EnableStartup,
  [switch]$SetupAudio,
  [string]$AssetDir = ''
)

$ErrorActionPreference = 'Stop'
function Find-AmethystNode {
  $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($node) { return $node.Source }
  foreach ($dir in @($env:ProgramW6432, $env:ProgramFiles, ${env:ProgramFiles(x86)}, "$env:LOCALAPPDATA\Programs")) {
    if (-not $dir) { continue }
    $path = Join-Path $dir 'nodejs\node.exe'
    if (Test-Path -LiteralPath $path -PathType Leaf) { return $path }
  }
}
$nodePath = Find-AmethystNode
if (-not $nodePath -and $SetupAudio) {
  $winget = Get-Command winget.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $winget) { throw 'WinGet is unavailable. Install Node.js LTS and retry.' }
  Write-Host 'Installing Node.js LTS for live audio...'
  & $winget.Source install --id OpenJS.NodeJS.LTS --exact --source winget --no-upgrade --accept-source-agreements
  $exit = $LASTEXITCODE
  $nodePath = Find-AmethystNode
  if (-not $nodePath) { throw "Node.js LTS is unavailable after WinGet (exit $exit). Install Node.js LTS and retry." }
}
if (-not $nodePath) {
  throw 'Node.js is required to run the Amethyst native helper.'
}

$nativeDir = Join-Path $env:LOCALAPPDATA 'AmethystConverter'
if (-not $AssetDir) {
  $spiceConfig = ([string](& spicetify path -c | Select-Object -Last 1)).Trim()
  if ($LASTEXITCODE -ne 0 -or -not $spiceConfig) { throw 'Could not locate Spicetify.' }
  $AssetDir = Join-Path (Split-Path -Parent $spiceConfig) 'Themes\Amethyst\assets\amethyst-converter'
}
New-Item -ItemType Directory -Force -Path $nativeDir,$assetDir | Out-Null
$service = Join-Path $nativeDir 'converter.cjs'
$configFile = Join-Path $nativeDir 'config.json'

$existing = if (Test-Path -LiteralPath $configFile -PathType Leaf) {
  Get-Content -LiteralPath $configFile -Raw -Encoding UTF8 | ConvertFrom-Json
} else {
  $null
}

$ffmpegPath = ''
if ($FFmpeg) {
  $ffmpegPath = (Resolve-Path -LiteralPath $FFmpeg).Path
  $ffprobePath = Join-Path (Split-Path -Parent $ffmpegPath) 'ffprobe.exe'
  if (-not (Test-Path -LiteralPath $ffprobePath -PathType Leaf)) {
    throw 'ffprobe.exe must be in the same folder as ffmpeg.exe.'
  }
} elseif ($existing -and $existing.ffmpeg -and (Test-Path -LiteralPath $existing.ffmpeg -PathType Leaf)) {
  $ffmpegPath = [string]$existing.ffmpeg
}

$settings = if ($existing -and $existing.port -and $existing.token) {
  [pscustomobject]@{
    port = [int]$existing.port
    token = [string]$existing.token
  }
} else {
  [pscustomobject]@{
    port = 39138
    token = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
  }
}

$headers = @{ Origin = 'https://xpui.app.spotify.com'; 'X-Amethyst-Token' = $settings.token }
function Get-NativeHealth {
  try {
    return Invoke-RestMethod -Uri "http://127.0.0.1:$($settings.port)/health" -Headers $headers -TimeoutSec 2
  } catch {
    return $null
  }
}

# Compile before replacing a running helper. This does not open an audio device.
$source = Join-Path $PSScriptRoot 'converter.cjs'
if ($SetupAudio) {
  & $nodePath $source --prepare-audio
  if ($LASTEXITCODE -ne 0) { throw 'Could not build the Windows audio analyzer. Check Node.js and .NET Framework 4.' }
}

# Stop only a previous instance at this user's exact helper path.
$escapedService = [regex]::Escape($service)
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine -match ('(?:^|[\s"])' + $escapedService + '(?:"|\s|$)') } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

Copy-Item -LiteralPath $source -Destination $service -Force
$config = @{ port = $settings.port; token = $settings.token; ffmpeg = $ffmpegPath }
[IO.File]::WriteAllText($configFile, ($config | ConvertTo-Json -Compress))

$helper = Start-Process -FilePath $nodePath -ArgumentList ('"{0}"' -f $service) -WorkingDirectory $nativeDir -WindowStyle Hidden -PassThru
$deadline = [DateTime]::UtcNow.AddSeconds(8)
$health = $null
while (-not ($health -and $health.version -ge 2)) {
  if ($helper.HasExited) { throw "The Amethyst helper exited. Check Node.js and port $($settings.port)." }
  if ([DateTime]::UtcNow -gt $deadline) { throw 'The Amethyst helper did not start.' }
  Start-Sleep -Milliseconds 250
  $health = Get-NativeHealth
}
if ($SetupAudio -and $health.capabilities -notcontains 'audio') {
  throw 'The Amethyst helper does not support audio on this PC.'
}

$manifest = @{
  port = $settings.port
  token = $settings.token
  capabilities = @($health.capabilities)
}
[IO.File]::WriteAllText((Join-Path $AssetDir 'native.json'), ($manifest | ConvertTo-Json -Compress))

if ($EnableStartup) {
  $launcher = Join-Path ([Environment]::GetFolderPath('Startup')) 'Amethyst Video Converter.vbs'
  $command = ('"{0}" "{1}"' -f $nodePath,$service).Replace('"', '""')
  try {
    Set-Content -LiteralPath $launcher -Encoding Unicode -Value ('CreateObject("WScript.Shell").Run "{0}", 0, False' -f $command)
  } catch {
    Write-Warning 'The helper is running, but Windows sign-in startup could not be configured.'
  }
}

$caps = if ($health.capabilities) { ($health.capabilities -join ', ') } else { 'none' }
Write-Host "Amethyst native helper is running on 127.0.0.1:$($settings.port) (capabilities: $caps)."
