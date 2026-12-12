param(
  [string]$FFmpeg = '',
  [switch]$EnableStartup
)

$ErrorActionPreference = 'Stop'
$nodePath = (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $nodePath) {
  throw 'Node.js is required to run the Amethyst native helper.'
}

$nativeDir = Join-Path $env:LOCALAPPDATA 'AmethystConverter'
$assetDir = Join-Path $env:APPDATA 'spicetify\Themes\Amethyst\assets\amethyst-converter'
New-Item -ItemType Directory -Force -Path $nativeDir,$assetDir | Out-Null
$service = Join-Path $nativeDir 'converter.cjs'
$configFile = Join-Path $nativeDir 'config.json'

$existing = if (Test-Path -LiteralPath $configFile -PathType Leaf) {
  Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json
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

# Stop any previously running Amethyst helper so updated converter.cjs and config.json take effect.
$escapedService = [regex]::Escape($service)
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine -match $escapedService } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'converter.cjs') -Destination $service -Force
$config = @{ port = $settings.port; token = $settings.token; ffmpeg = $ffmpegPath }
[IO.File]::WriteAllText($configFile, ($config | ConvertTo-Json -Compress))

Start-Process -FilePath $nodePath -ArgumentList ('"{0}"' -f $service) -WindowStyle Hidden
$deadline = [DateTime]::UtcNow.AddSeconds(8)
$health = $null
while (-not ($health -and $health.version -ge 2)) {
  if ([DateTime]::UtcNow -gt $deadline) { throw 'The Amethyst helper did not start.' }
  Start-Sleep -Milliseconds 250
  $health = Get-NativeHealth
}

$manifest = @{
  port = $settings.port
  token = $settings.token
  capabilities = @($health.capabilities)
}
[IO.File]::WriteAllText((Join-Path $assetDir 'native.json'), ($manifest | ConvertTo-Json -Compress))

if ($EnableStartup) {
  $launcher = Join-Path ([Environment]::GetFolderPath('Startup')) 'Amethyst Video Converter.vbs'
  $command = ('"{0}" "{1}"' -f $nodePath,$service).Replace('"', '""')
  Set-Content -LiteralPath $launcher -Encoding Unicode -Value ('CreateObject("WScript.Shell").Run "{0}", 0, False' -f $command)
}

$caps = if ($health.capabilities) { ($health.capabilities -join ', ') } else { 'none' }
Write-Host "Amethyst native helper is running on 127.0.0.1:$($settings.port) (capabilities: $caps)."
