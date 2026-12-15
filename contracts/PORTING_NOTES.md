# Uniswap V2 Port Notes

LiberSwap's DEX contracts are a Solidity 0.8.30 port of Uniswap V2. The port keeps
the original pair, factory, and router behavior so that on-chain integrations
remain compatible with the V2 ABI.

## Upstream sources

- `Uniswap/v2-core` at commit `6a9e7c97860676e0992f22a49665760444c1cdf5` (GPL-3.0)
- `Uniswap/v2-periphery` at commit `ed24991304291297c3b4a52818d02f46a17aa9a2` (GPL-3.0)
- `Uniswap/solidity-lib` at commit `c01640b0f0f1d8a85cba8de378cc48469fcfd9a6` (GPL-3.0)

The local upstream checkouts used during porting were not committed.

## Ported files

Core, under `contracts/src/dex/`:

- `UniswapV2Factory.sol`, `UniswapV2Pair.sol`, `UniswapV2ERC20.sol`
- `interfaces/IERC20.sol`, `IUniswapV2Factory.sol`, `IUniswapV2Pair.sol`,
  `IUniswapV2ERC20.sol`, `IUniswapV2Callee.sol`
- `libraries/SafeMath.sol`, `Math.sol`, `UQ112x112.sol`

Periphery and shared libraries, under `contracts/src/dex/`:

- `UniswapV2Router02.sol`
- `interfaces/IUniswapV2Router01.sol`, `IUniswapV2Router02.sol`, `IWETH.sol`
- `libraries/UniswapV2Library.sol`, `TransferHelper.sol`

`WETH9.sol` in the same folder is LiberSwap's standard wrapper for native QMS.

## Changes from upstream

1. Pragma directives were updated to Solidity `^0.8.30`.
2. GPL-3.0 SPDX headers were added to the copied core and periphery sources.
3. Constructor `public` visibility was removed for Solidity 0.8.
4. `uint(-1)` and `uint112(-1)` became `type(uint256).max` and
   `type(uint112).max`.
5. The intentional overflow in `UniswapV2Pair._update` is wrapped in
   `unchecked` to preserve V2 cumulative-price behavior.
6. Package imports were replaced with local relative imports, and missing
   interface imports were made explicit.
7. `factory()` and `WETH()` in `IUniswapV2Router01` are `view`.
8. Address conversions in `UniswapV2Library.pairFor` use explicit Solidity 0.8
   casts.
9. The pair init-code hash in `UniswapV2Library.pairFor` matches the compiled
   `UniswapV2Pair` bytecode. It must be recomputed whenever pair source or
   compiler settings change.
10. Assembly `chainid` became `chainid()` in `UniswapV2ERC20`.
11. Duplicate event declarations were removed from `UniswapV2ERC20` and
    `UniswapV2Factory`.
12. `UniswapV2Pair` inherits `UniswapV2ERC20` directly; the ABI is unchanged.
13. `TransferHelper.sol` differs only in pragma and SPDX header.

## Build profile

`contracts/foundry.toml` pins:

- `solc = "0.8.30"`
- `evm_version = "osaka"`
- optimizer enabled, 200 runs
- `bytecode_hash = "none"`

Disabling metadata hashing keeps the pair bytecode and init-code hash stable
when unrelated project files change. The active deployment addresses are in
`deployments/qms-testnet.json`.

## License

The ported DEX contracts are licensed under GPL-3.0-only. If you distribute a
modified version, keep it under GPL-3.0-only and document your changes.
