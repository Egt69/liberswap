import type { Address } from 'viem'
import deploymentsJson from '../../../deployments/qms-testnet.json'

const d = deploymentsJson as unknown as Record<string, string>

export const ADDR = {
  kusdc: d.kUSDC as Address,
  kusdt: d.kUSDT as Address,
  factory: d.factory as Address,
  router: d.router as Address,
  weth: d.weth as Address,
  pair: d.pair_kUSDC_kUSDT as Address,
  pairWethKusdc: d.pair_weth_kusdc as Address,
  pairWethKusdt: d.pair_weth_kusdt as Address,
  launchFactory: d.launchFactory as Address | undefined,
  testFaucet: d.testFaucet as Address | undefined,
  entryPointV07: d.entryPointV07 as Address | undefined,
  hybridFactory: d.hybridAccountFactory as Address | undefined,
} as const

type StablecoinDeployment = {
  lUSD?: string
  vault?: string
  tcol?: string
  tcolOracle?: string
  nativeOracle?: string
  pair_lUSD_weth?: string
  wethPriceUsd8?: number
  nativePriceUsd8?: number
  note?: string
}

const stablecoin = ((deploymentsJson as unknown as { stablecoin?: StablecoinDeployment }).stablecoin) ?? {}

// The CDP deployment is optional so an older deployment JSON still loads.
export const STABLE = {
  lusd: stablecoin.lUSD as Address | undefined,
  vault: stablecoin.vault as Address | undefined,
  tcol: stablecoin.tcol as Address | undefined,
  tcolOracle: stablecoin.tcolOracle as Address | undefined,
  nativeOracle: stablecoin.nativeOracle as Address | undefined,
  pairLusdWeth: stablecoin.pair_lUSD_weth as Address | undefined,
  wethPriceUsd8: stablecoin.wethPriceUsd8,
  nativePriceUsd8: stablecoin.nativePriceUsd8,
  note: stablecoin.note,
} as const

// Stablecoins used for the $1 testnet assumption and for stable-pair labels.
export const STABLECOINS = new Set(
  [ADDR.kusdc, ADDR.kusdt, STABLE.lusd]
    .filter(Boolean)
    .map((address) => String(address).toLowerCase()),
)

// Retired test stables from previous deployments. Hidden from token lists,
// but still used as detected partners for old launched-token pairs (e.g. SMKT).
export const LEGACY_STABLES = new Set([
  '0x2da332470e8b62322e0e18035e8c7b005e8c029d', // old tUSDC
  '0xdf2f34e6c0fbdd06b114af69ad33a9575209e8e1', // old tUSDT
  '0xe8bf084edec6a089f66e9c9fff2e6b5c935f4ef3', // old CDP token
  '0xb8267cd92d80b9186c34fe3f10a52561cbcabcc2', // previous kUSDC deployment
  '0x42c3eb898147e2894a0bc9f3ad907bec1e1a747b', // previous kUSDT deployment
  '0xa04beb7bfb7814195c817068f64823a4a2364bb7', // retired kUSDC (1B deployment)
  '0xa003bf7c649d6a3945e0cd65ca13b03d0174ea67', // retired kUSDT (1B deployment)
  '0xd9c9e49fc89db9d215b2268f60bac0d5f8ac29a0', // retired kUSD CDP token, replaced by the LiberUSD deployment
])

export const LEGACY_PAIRS = new Set([
  '0xe2bbd63b0eb6055ad3d6c8b66961f4a403bc7825', // old tUSDC/tUSDT DEX pair
  '0x937d03fa1415ac70e5e7f6493d3fa26e03b0e48d', // old StableSwap pair
  '0xc2d31b32aec9403d0036937f1e0a84e5bb4994b9', // previous kUSDC/kUSDT pair
  '0x422aee66012f35a65bf5658b3e7e92c45d391ea9', // previous StableSwap kUSDC/kUSDT
  '0xb788bc6b56d3350ec74bd9a052fbba7c8de8354b', // retired kUSDC/kUSDT pair
  '0xb31e54a5c2f7c3aad478798f787b0164de76f53a', // retired WETH/kUSDC pair
  '0xe677cd6558fd6daB3e05F98ec5585CB66372215f', // retired WETH/kUSDT pair
  '0x35ad57b22daab2785ee6cc5b8cc003c2e27b8bdd', // retired CDP/WETH pair
])

const envIndexer = ((import.meta.env.VITE_INDEXER_URL as string | undefined) ?? '').trim()

// The indexer is optional. Without a configured URL the Market adapter reads
// pools and swap history directly from QMS RPC and the public QMSScan API, so a
// production bundle never falls back to a developer's localhost.
export const INDEXER_URL = envIndexer.replace(/\/$/, '')
export const USING_DIRECT_DATA = INDEXER_URL === ''
