param(
    [Parameter(Mandatory = $true)][string]$Account,
    [double]$AmountQms = 0.05
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$deployment = Get-Content (Join-Path $root 'deployments/qms-testnet.json') | ConvertFrom-Json
$entryPoint = $deployment.entryPointV07
if (-not $entryPoint) { throw 'entryPointV07 is missing from deployments/qms-testnet.json.' }

$line = Get-Content (Join-Path $root '.env') | Where-Object { $_ -match '^PRIVATE_KEY=' } | Select-Object -First 1
if (-not $line) { throw 'PRIVATE_KEY is missing from the root .env file.' }
$key = ($line -split '=', 2)[1].Trim().Trim('"')

$body = '{"jsonrpc":"2.0","id":1,"method":"eth_getBlockByNumber","params":["latest",false]}'
$block = Invoke-RestMethod -Uri $deployment.rpcUrl -Method Post -ContentType 'application/json' -Body $body
$baseFee = [Convert]::ToUInt64($block.result.baseFeePerGas, 16)
$priority = 2000000000
$maxFee = [uint64](($baseFee * 2 + $priority) * 120 / 100)
$wei = [bigint]([math]::Round($AmountQms * 1000000000)) * 1000000000n

Write-Host "Depositing $AmountQms QMS to EntryPoint for $Account"
cast send $entryPoint 'depositTo(address)' $Account --value $wei.ToString() `
    --rpc-url $deployment.rpcUrl --private-key $key `
    --gas-price $maxFee --priority-gas-price $priority
