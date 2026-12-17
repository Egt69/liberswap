import { parseAbi } from 'viem'

const erc20Human = [
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
  'function balanceOf(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 value) returns (bool)',
  'function transfer(address to, uint256 value) returns (bool)',
  'function transferFrom(address from, address to, uint256 value) returns (bool)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event Approval(address indexed owner, address indexed spender, uint256 value)',
] as const

export const erc20Abi = parseAbi([...erc20Human])

export const wethAbi = parseAbi([
  'function deposit() payable',
  'function withdraw(uint256 value)',
  'function balanceOf(address owner) view returns (uint256)',
])

export const pairAbi = parseAbi([
  ...erc20Human,
  'function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function factory() view returns (address)',
  'function nonces(address owner) view returns (uint256)',
  'function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
])

export const factoryAbi = parseAbi([
  'function getPair(address tokenA, address tokenB) view returns (address pair)',
  'function allPairsLength() view returns (uint256)',
  'event PairCreated(address indexed token0, address indexed token1, address pair, uint256)',
])

export const routerAbi = parseAbi([
  'function factory() view returns (address)',
  'function WETH() view returns (address)',
  'function quote(uint256 amountA, uint256 reserveA, uint256 reserveB) pure returns (uint256 amountB)',
  'function getAmountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut) pure returns (uint256 amountOut)',
  'function getAmountIn(uint256 amountOut, uint256 reserveIn, uint256 reserveOut) pure returns (uint256 amountIn)',
  'function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)',
  'function getAmountsIn(uint256 amountOut, address[] path) view returns (uint256[] amounts)',
  'function addLiquidity(address tokenA, address tokenB, uint256 amountADesired, uint256 amountBDesired, uint256 amountAMin, uint256 amountBMin, address to, uint256 deadline) returns (uint256 amountA, uint256 amountB, uint256 liquidity)',
  'function removeLiquidity(address tokenA, address tokenB, uint256 liquidity, uint256 amountAMin, uint256 amountBMin, address to, uint256 deadline) returns (uint256 amountA, uint256 amountB)',
  'function removeLiquidityWithPermit(address tokenA, address tokenB, uint256 liquidity, uint256 amountAMin, uint256 amountBMin, address to, uint256 deadline, bool approveMax, uint8 v, bytes32 r, bytes32 s) returns (uint256 amountA, uint256 amountB)',
  'function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)',
  'function swapTokensForExactTokens(uint256 amountOut, uint256 amountInMax, address[] path, address to, uint256 deadline) returns (uint256[] amounts)',
  'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
  'function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)',
  'function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline) payable returns (uint256 amountToken, uint256 amountETH, uint256 liquidity)',
  'function removeLiquidityETH(address token, uint256 liquidity, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline) returns (uint256 amountToken, uint256 amountETH)',
])

export const oracleAbi = parseAbi([
  'function decimals() view returns (uint8)',
  'function latestPrice() view returns (uint256 price, uint256 updatedAt)',
])

// MockOracle used by the testnet CDP. The owner can set prices manually.
export const mockOracleAbi = parseAbi([
  'function decimals() view returns (uint8)',
  'function latestPrice() view returns (uint256 price, uint256 updatedAt)',
  'function owner() view returns (address)',
  'function setPrice(uint256 newPrice)',
])

export const ownerAbi = parseAbi([
  'function owner() view returns (address)',
])

export const launchTokenInfoAbi = parseAbi([
  ...erc20Human,
  'function owner() view returns (address)',
  'function logoUrl() view returns (string)',
  'function description() view returns (string)',
])

export const launchFactoryAbi = parseAbi([
  'struct LaunchParams { string name; string symbol; uint8 decimals; uint256 totalSupply; string logoUrl; string description; address quoteToken; uint256 tokenLiquidity; uint256 quoteLiquidity; uint256 tokenMinimum; uint256 quoteMinimum; bool renounceOwnership; }',
  'function launchToken(LaunchParams params) returns (address token, address pair)',
  'function launchedCount() view returns (uint256)',
  'function launchedTokens(uint256 index) view returns (address)',
  'function lastLaunchedBy(address creator) view returns (address)',
  'event TokenLaunched(address indexed creator, address indexed token, address indexed pair, address quoteToken, uint256 totalSupply, uint256 tokenLiquidity, uint256 quoteLiquidity, bool renounced)',
])

export const vaultAbi = parseAbi([
  'function lusd() view returns (address)',
  'function tcol() view returns (address)',
  'function tcolDecimals() view returns (uint8)',
  'function tcolOracle() view returns (address)',
  'function nativeOracle() view returns (address)',
  'function minCollateralRatioBps() view returns (uint256)',
  'function liquidationThresholdBps() view returns (uint256)',
  'function liquidationBonusBps() view returns (uint256)',
  'function mintFeeBps() view returns (uint256)',
  'function maxPriceAge() view returns (uint256)',
  'function feeReceiver() view returns (address)',
  'function paused() view returns (bool)',
  'function getVaultAccount(address owner) view returns (uint256 tcolAmount, uint256 nativeAmount, uint256 debtAmount)',
  'function getCollateralValue18(address owner) view returns (uint256)',
  'function getCollateralRatioBps(address owner) view returns (uint256)',
  'function getMaxAdditionalDebt(address owner) view returns (uint256)',
  'function isLiquidatable(address owner) view returns (bool)',
  'function getLiquidationPriceTcol(address owner) view returns (uint256)',
  'function getLiquidationPriceNative(address owner) view returns (uint256)',
  'function depositTcol(uint256 amount)',
  'function depositNative() payable',
  'function withdrawTcol(uint256 amount)',
  'function withdrawNative(uint256 amount)',
  'function mintLusd(uint256 amount)',
  'function repay(uint256 amount)',
  'function liquidate(address owner, uint256 repayAmount) returns (uint256 seizedTcol, uint256 seizedNative)',
  'event TcolDeposited(address indexed user, uint256 amount)',
  'event NativeDeposited(address indexed user, uint256 amount)',
  'event TcolWithdrawn(address indexed user, uint256 amount)',
  'event NativeWithdrawn(address indexed user, uint256 amount)',
  'event LusdMinted(address indexed user, uint256 grossAmount, uint256 feeAmount, uint256 netAmount)',
  'event DebtRepaid(address indexed user, uint256 amount)',
  'event VaultLiquidated(address indexed owner, address indexed liquidator, uint256 repayAmount, uint256 seizedTcol, uint256 seizedNative)',
  'event BadDebtWrittenOff(address indexed owner, uint256 writtenOffDebt)',
])

export const stablePairAbi = parseAbi([
  ...erc20Human,
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function factory() view returns (address)',
  'function getReserves() view returns (uint256 reserve0, uint256 reserve1)',
  'function amplification() view returns (uint256)',
  'function feeBps() view returns (uint256)',
  'function getAmountOut(address tokenIn, uint256 amountIn) view returns (uint256 amountOut)',
  'function getD(uint256 x, uint256 y) view returns (uint256)',
  'function addLiquidity(uint256 amount0, uint256 amount1, uint256 minimumLp, address to) returns (uint256 liquidity)',
  'function removeLiquidity(uint256 lpAmount, address to) returns (uint256 amount0, uint256 amount1)',
  'function swapExactIn(address tokenIn, uint256 amountIn, uint256 minimumOut, address to) returns (uint256 amountOut)',
  'function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function nonces(address owner) view returns (uint256)',
])

export const stableFactoryAbi = parseAbi([
  'function getPair(address tokenA, address tokenB) view returns (address pair)',
  'function allStablePairsLength() view returns (uint256)',
  'function createStablePair(address tokenA, address tokenB, uint256 amplification, uint256 feeBps) returns (address pair)',
  'event PairCreated(address indexed token0, address indexed token1, address pair, uint256 pairCount)',
])

export const entryPointAbi = parseAbi([
  'function balanceOf(address account) view returns (uint256)',
  'function depositTo(address account) payable',
])

export const faucetAbi = parseAbi([
  'function claim(address token)',
  'function claimAll()',
  'function claimAmount(address token) view returns (uint256)',
  'function lastClaim(address token, address user) view returns (uint256)',
  'function nextClaimAt(address token, address user) view returns (uint256)',
  'function canClaim(address token, address user) view returns (bool)',
  'function CLAIM_INTERVAL() view returns (uint256)',
  'function supportedTokens() view returns (address[])',
  'event Claimed(address indexed user, address indexed token, uint256 amount)',
])
