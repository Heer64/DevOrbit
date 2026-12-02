# Start from repo root OR e2e folder; no installed tools beyond the existing E2E Playwright.
$ErrorActionPreference = 'Stop'
$e2e = Split-Path -Parent $PSScriptRoot
Set-Location $e2e
New-Item -ItemType Directory -Force .\nfr-s356\evidence | Out-Null
npx playwright test tests/s356-nfr-extended.spec.js --reporter=list *>&1 | Tee-Object -FilePath .\nfr-s356\evidence\nfr-extended-run.txt
Write-Host "Evidence: e2e\nfr-s356\evidence (screenshots, observations.json, raw output)" -ForegroundColor Cyan
