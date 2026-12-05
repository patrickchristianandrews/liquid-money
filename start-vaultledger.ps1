$nodeDir = 'C:\Users\patri\AppData\Local\Programs\nodejs'
if (Test-Path $nodeDir) {
  $env:Path = "$nodeDir;$env:Path"
}
Set-Location $PSScriptRoot
Write-Host "Starting VaultLedger at http://127.0.0.1:4173 ..." -ForegroundColor Green
node dist/server/index.js
