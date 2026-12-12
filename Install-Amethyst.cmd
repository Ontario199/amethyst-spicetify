@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; $setup = Join-Path ([IO.Path]::GetTempPath()) ('Amethyst-Setup-' + [guid]::NewGuid().ToString('N') + '.ps1'); try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/Ontario199/amethyst-spicetify/main/install-online.ps1' -OutFile $setup; & $setup } finally { Remove-Item -LiteralPath $setup -Force -ErrorAction SilentlyContinue }"
set "result=%ERRORLEVEL%"
pause
exit /b %result%
