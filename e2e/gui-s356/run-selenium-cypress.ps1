# Optional helper: only runs tests; servers must already be up. It does NOT start or stop your server processes.
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
npm install
if($LASTEXITCODE -ne 0){ throw 'GUI npm install failed' }
npm run selenium:chrome
if($LASTEXITCODE -ne 0){ Write-Warning 'Selenium Chrome failed (see log)' }
npm run cypress:chrome
if($LASTEXITCODE -ne 0){ Write-Warning 'Cypress Chrome failed (see log)' }
