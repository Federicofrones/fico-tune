# Publicar FICO TUNE en GitHub Pages con un clic
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "=== FICO TUNE · Publicador GitHub Pages ===" -ForegroundColor Cyan
gh auth status 2>$null
if ($LASTEXITCODE -ne 0) {
    Write-Host "Iniciando sesion en GitHub (se abrira el navegador)..." -ForegroundColor Yellow
    gh auth login --web -p https
}

$repoName = "fico-tune"
$remote = git remote get-url origin 2>$null
if (-not $remote) {
    Write-Host "Creando repositorio publico '$repoName' y subiendo codigo..." -ForegroundColor Cyan
    gh repo create $repoName --public --source=. --remote=origin --push
} else {
    Write-Host "Subiendo cambios a $remote ..." -ForegroundColor Cyan
    git push -u origin main
}

$owner = (gh api user --jq .login).Trim()
Write-Host "Activando GitHub Pages (GitHub Actions)..." -ForegroundColor Cyan
gh api -X POST "repos/$owner/$repoName/pages" -f build_type=workflow 2>$null | Out-Null
gh api -X PUT "repos/$owner/$repoName/pages" -f build_type=workflow 2>$null | Out-Null

$url = "https://$owner.github.io/$repoName/"
Write-Host "`nLISTO! En ~30 segundos tu app estara disponible 24/7 en:" -ForegroundColor Green
Write-Host "  $url" -ForegroundColor White
Write-Host "Abre esa URL en Bluefy en tu iPhone 15 (o en Chrome en tus Samsung)." -ForegroundColor Yellow
