param(
    [switch]$BuildOnly,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$CargoArgs
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$cargo = if ($env:CARGO) { $env:CARGO } else { "cargo" }

Push-Location (Join-Path $root "indexer")
try {
    if ($BuildOnly) {
        & $cargo build @CargoArgs
    }
    else {
        & $cargo run @CargoArgs
    }
    exit $LASTEXITCODE
}
finally {
    Pop-Location
}
