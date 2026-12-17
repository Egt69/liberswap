$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$webDir = Join-Path $root 'frontend'
$bundlerScript = Join-Path $root 'scripts/run-bundler.ps1'
$logDir = Join-Path $env:TEMP 'liberswap-local'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

function Test-Port([int]$Port) {
  return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}

if (-not (Test-Port 5173)) {
  Start-Process -FilePath 'npm.cmd' `
    -ArgumentList @('run', 'dev', '--', '--port', '5173', '--strictPort') `
    -WorkingDirectory $webDir `
    -RedirectStandardOutput (Join-Path $logDir 'web.out.log') `
    -RedirectStandardError (Join-Path $logDir 'web.err.log') `
    -WindowStyle Hidden
}

if (-not (Test-Port 4337)) {
  Start-Process -FilePath 'powershell.exe' `
    -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$bundlerScript`"" `
    -WorkingDirectory $root `
    -RedirectStandardOutput (Join-Path $logDir 'bundler.out.log') `
    -RedirectStandardError (Join-Path $logDir 'bundler.err.log') `
    -WindowStyle Hidden
}

Write-Host 'Web: http://localhost:5173/'
Write-Host 'Bundler: http://127.0.0.1:4337'
Write-Host "Logs: $logDir"
