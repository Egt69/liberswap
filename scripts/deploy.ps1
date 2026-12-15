$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($root)) {
    $root = (Get-Location).Path
}
$envPath = Join-Path $root ".env"
if (-not (Test-Path $envPath)) {
    throw ".env not found at $envPath"
}

$privateKey = $null
foreach ($line in (Get-Content $envPath)) {
    $trimmed = $line.Trim()
    if ($trimmed -match "^PRIVATE_KEY\s*=\s*(.+)$") {
        $privateKey = $Matches[1].Trim().Trim('"').Trim("'")
        break
    }
    if ($trimmed -match "^0x[0-9a-fA-F]{64}$") {
        $privateKey = $trimmed
        break
    }
}
if ([string]::IsNullOrWhiteSpace($privateKey)) {
    throw "No PRIVATE_KEY found in .env. Use PRIVATE_KEY=0x... format."
}

$env:PRIVATE_KEY = $privateKey

$forge = Join-Path $HOME ".foundry\bin\forge.exe"
if (-not (Test-Path $forge)) {
    $forge = "forge"
}

Push-Location (Join-Path $root "contracts")
try {
    & $forge script script/DeployBaseV2.s.sol:DeployBaseV2Script --rpc-url "https://rpc.testnet.qms.finance" --chain 19480 --broadcast -vvv
    exit $LASTEXITCODE
}
finally {
    Pop-Location
}
