# Actualizar FICO TUNE en GitHub Pages (https://federicofrones.github.io/fico-tune/)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

git add -A
git commit -m "Update FICO TUNE" 2>$null
git push origin main
git branch -D gh-pages 2>$null
git subtree split --prefix=app -b gh-pages
git push -f origin gh-pages
Write-Host "Actualizado en https://federicofrones.github.io/fico-tune/" -ForegroundColor Green
