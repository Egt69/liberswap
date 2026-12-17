$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root '.env'
$deployments = Join-Path $root 'deployments/qms-testnet.json'
$altoDir = Join-Path $root 'bundler/alto'

if (-not (Test-Path $envFile)) {
    throw 'Root .env is required with PRIVATE_KEY (testnet only).'
}
$line = Get-Content $envFile | Where-Object { $_ -match '^PRIVATE_KEY=' } | Select-Object -First 1
if (-not $line) {
    throw 'PRIVATE_KEY is missing from the root .env file.'
}
$key = ($line -split '=', 2)[1].Trim().Trim('"')
$rpc = (Get-Content $deployments | ConvertFrom-Json).rpcUrl
$entryPoint = (Get-Content $deployments | ConvertFrom-Json).entryPointV07
if (-not $entryPoint) {
    throw 'entryPointV07 is missing from deployments/qms-testnet.json.'
}

Set-Location $altoDir
if (-not (Test-Path 'src/esm/cli/alto.js')) {
    pnpm build:all
}
if (-not (Test-Path 'src/contracts/EntryPointFilterOpsOverride.sol/EntryPointFilterOpsOverride07.json')) {
    pnpm build:contracts
}

Write-Host 'Starting Alto for QMS Testnet on http://127.0.0.1:4337 (testnet key from .env)'
node .\src\esm\cli\alto.js run `
    --entrypoints $entryPoint `
    --rpc-url $rpc `
    --network-name qms-testnet `
    --port 4337 `
    --safe-mode false `
    --dangerous-skip-user-operation-validation true `
    --code-override-support false `
    --enable-cors true `
    --refilling-wallets false `
    --min-balance 0 `
    --gas-price-bump 120 `
    --v7-executor-private-keys $key `
    --utility-private-key $key
