$ErrorActionPreference = 'Stop'

$web = Join-Path $PSScriptRoot 'web'
$dist = Join-Path $PSScriptRoot 'dist'
$extension = Join-Path $dist 'amethyst-web'
New-Item -ItemType Directory -Force -Path $extension | Out-Null

Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'scenes.js') -Destination (Join-Path $web 'scenes.js') -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'theme.js') -Destination (Join-Path $web 'theme.js') -Force
$css = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'user.css'))
$css = $css.Replace('.Root__main-view', ':is(#main-view, .Root__main-view)')
$css = $css.Replace('.Root__globalNav', ':is(#global-nav-bar, .Root__globalNav)')
$css = $css.Replace('.Root__top-container', ':is([data-testid="root"], .Root__top-container)')
$css = $css.Replace('.Root__nav-bar', ':is(#Desktop_LeftSidebar_Id, .Root__nav-bar)')
$css = $css.Replace('.Root__right-sidebar', ':is(#Desktop_RightSidebar_Id, .Root__right-sidebar, [data-testid="right-sidebar"])')
$css = $css.Replace('.Root__now-playing-bar', ':is([data-testid="now-playing-bar"], .Root__now-playing-bar)')
[IO.File]::WriteAllText((Join-Path $web 'user.css'), $css)

$files = @('manifest.json', 'background.js', 'audio.html', 'audio.js', 'scenes.js', 'theme.js', 'user.css', 'web.css', 'README.md')
foreach ($file in $files) {
  Copy-Item -LiteralPath (Join-Path $web $file) -Destination (Join-Path $extension $file) -Force
}

$archive = Join-Path $dist 'Amethyst-Web.zip'
$entries = @($files | ForEach-Object { Join-Path $extension $_ })
Compress-Archive -LiteralPath $entries -DestinationPath $archive -Force
Write-Host "Load unpacked: $web"
Write-Host "ZIP: $archive"
