# Run from DevOrbit\frontend. Install official plugins, not the obsolete "stryker" package.
$ErrorActionPreference = "Continue"
npm install --no-save --package-lock=false @stryker-mutator/core@10.1.1 @stryker-mutator/vitest-runner@10.1.1
if ($LASTEXITCODE -ne 0) { Write-Host "Install failed; share error and stop."; exit 1 }
$runner = Join-Path (Get-Location) "node_modules\.bin\stryker.cmd"
if (!(Test-Path $runner)) { Write-Host "Missing official Stryker binary"; exit 1 }
foreach ($s in @(3,5,6)) {
  Write-Host "`n######## Sprint $s mutation ########" -ForegroundColor Cyan
  & $runner run "mutation-s356/stryker.sprint$s.config.json" 2>&1 | Tee-Object -FilePath "mutation-s356/sprint$s-output.txt"
  Write-Host "SPRINT $s EXIT CODE $LASTEXITCODE" -ForegroundColor Yellow
}
Write-Host "`nEvidence: frontend\mutation-s356\sprint*-output.txt and mutation-s356\reports\sprint*" -ForegroundColor Green
