$ErrorActionPreference = 'Stop'

Write-Host "Configuring git hooksPath -> .githooks" -ForegroundColor Cyan

git config core.hooksPath .githooks

Write-Host "Done. Current setting:" -ForegroundColor Green
git config --get core.hooksPath
