$ErrorActionPreference = 'Stop'
$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$previewRoot = Join-Path $PSScriptRoot 'prototype'
$dependencyRoot = Join-Path $projectRoot 'frontend\admin-dashboard\node_modules'
$viteEntry = Join-Path $dependencyRoot 'vite\bin\vite.js'
if (-not (Test-Path -LiteralPath $viteEntry)) {
    throw 'The existing admin-dashboard dependencies are required. This helper does not install packages or start a backend.'
}
$previewDependencies = Join-Path $previewRoot 'node_modules'
if (-not (Test-Path -LiteralPath $previewDependencies)) {
    New-Item -ItemType Junction -Path $previewDependencies -Target $dependencyRoot | Out-Null
}
Write-Output 'Khaliduo design preview: http://127.0.0.1:5192'
Write-Output 'Fictional local data. Stop with Ctrl+C. No backend or database is started.'
& node $viteEntry --config (Join-Path $previewRoot 'vite.config.mjs')
exit $LASTEXITCODE
