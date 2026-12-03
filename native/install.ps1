param(
  [Parameter(Mandatory = $true)][string]$FFmpeg,
  [switch]$EnableStartup
)

$ErrorActionPreference = 'Stop'
$ffmpegPath = (Resolve-Path -LiteralPath $FFmpeg).Path
$ffprobePath = Join-Path (Split-Path -Parent $ffmpegPath) 'ffprobe.exe'
if (-not (Test-Path -LiteralPath $ffprobePath -PathType Leaf)) {
  throw 'ffprobe.exe must be in the same folder as ffmpeg.exe.'
}
$nodePath = (Get-Command node.exe).Source
$nativeDir = Join-Path $env:LOCALAPPDATA 'AmethystConverter'
$assetDir = Join-Path $env:APPDATA 'spicetify\Themes\Amethyst\assets\amethyst-converter'
New-Item -ItemType Directory -Force -Path $nativeDir,$assetDir | Out-Null
$service = Join-Path $nativeDir 'converter.cjs'
$configFile = Join-Path $nativeDir 'config.json'

$settings = if (Test-Path -LiteralPath $configFile) {
  Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json
} else {
  [pscustomobject]@{
    port = 39138
    token = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
  }
}
$headers = @{ Origin = 'https://xpui.app.spotify.com'; 'X-Amethyst-Token' = $settings.token }
function Test-NativeConverter {
  try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$($settings.port)/health" -Headers $headers -TimeoutSec 2
    return ($health.version -eq 1)
  } catch {
    return $false
  }
}

Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'converter.cjs') -Destination $service -Force
$config = @{ port = $settings.port; token = $settings.token; ffmpeg = $ffmpegPath }
[IO.File]::WriteAllText($configFile, ($config | ConvertTo-Json -Compress))
if (-not (Test-NativeConverter)) {
  Start-Process -FilePath $nodePath -ArgumentList ('"{0}"' -f $service) -WindowStyle Hidden
  $deadline = [DateTime]::UtcNow.AddSeconds(8)
  while (-not (Test-NativeConverter)) {
    if ([DateTime]::UtcNow -gt $deadline) { throw 'The Amethyst converter did not start.' }
    Start-Sleep -Milliseconds 250
  }
}

$manifest = @{ port = $settings.port; token = $settings.token }
[IO.File]::WriteAllText((Join-Path $assetDir 'native.json'), ($manifest | ConvertTo-Json -Compress))

if ($EnableStartup) {
  $launcher = Join-Path ([Environment]::GetFolderPath('Startup')) 'Amethyst Video Converter.vbs'
  $command = ('"{0}" "{1}"' -f $nodePath,$service).Replace('"', '""')
  Set-Content -LiteralPath $launcher -Encoding Unicode -Value ('CreateObject("WScript.Shell").Run "{0}", 0, False' -f $command)
}
