param(
    [Parameter(Mandatory = $true)]
    [string]$RepoUrl
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot '.git'))) {
    throw 'В папке нет git-репозитория. Запустите скрипт из папки lampa-toolkit.'
}

if ($RepoUrl -notmatch '^https://github\.com/.+/.+\.git$') {
    Write-Host 'Ожидается URL вида https://github.com/USER/REPO.git' -ForegroundColor Yellow
}

$existing = git remote 2>$null
if ($existing -contains 'origin') {
    git remote remove origin
}

git remote add origin $RepoUrl
Write-Host "Push в $RepoUrl ..." -ForegroundColor Cyan
git push -u origin main

Write-Host ''
Write-Host 'Готово. Теперь включите GitHub Pages или используйте jsDelivr из PUBLISH.md.' -ForegroundColor Green
