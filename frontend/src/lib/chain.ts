import { createConfig, http } from 'wagmi'
import { defineChain } from 'viem'
import deploymentsJson from '../../../deployments/qms-testnet.json'
import { liberWalletConnector } from './wallet/connector'

type NetworkDeployment = {
  chainId: number
  rpcUrl: string
  explorerUrl: string
}

const deployment = deploymentsJson as unknown as NetworkDeployment

function trimUrl(value: string | undefined): string {
  return (value ?? '').trim().replace(/\/+$/, '')
}

// The deployment file is the single source of truth for the active network.
// Environment variables only exist so a fork or a private RPC can be used
// without editing the tracked deployment file.
export const CHAIN_ID = deployment.chainId
export const RPC_URL =
  trimUrl(import.meta.env.VITE_RPC_URL as string | undefined) || trimUrl(deployment.rpcUrl)
export const EXPLORER_URL =
  trimUrl(import.meta.env.VITE_EXPLORER_URL as string | undefined) || trimUrl(deployment.explorerUrl)
export const WS_URL = RPC_URL.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:')

export function explorerAddress(address: string): string {
  return `${EXPLORER_URL}/address/${address}`
}

export function explorerToken(address: string): string {
  return `${EXPLORER_URL}/token/${address}`
}

export function explorerTx(hash: string): string {
  return `${EXPLORER_URL}/tx/${hash}`
}

export const qmsTestnet = defineChain({
  id: CHAIN_ID,
  name: 'QMS Testnet',
  nativeCurrency: { name: 'QMS', symbol: 'QMS', decimals: 18 },
  rpcUrls: {
    default: {
      http: [RPC_URL],
      webSocket: [WS_URL],
    },
  },
  blockExplorers: {
    default: { name: 'QMSScan', url: EXPLORER_URL },
  },
  contracts: {
    multicall3: {
      address: '0xcA11bde05977b3631167028862bE2a173976CA11',
      blockCreated: 0,
    },
  },
  testnet: true,
})

export const wagmiConfig = createConfig({
  chains: [qmsTestnet],
  // Liber Wallet is the only supported connector. EIP-6963 discovery and
  // injected connectors would auto-authorize browser extensions on reload,
  // which surfaced a second wallet that was never chosen in this app.
  multiInjectedProviderDiscovery: false,
  // Wallet keys live in memory and are wiped on reload, so persisting a wagmi
  // session would only restore stale addresses from older builds.
  storage: null,
  connectors: [liberWalletConnector],
  transports: {
    [qmsTestnet.id]: http(RPC_URL),
  },
})
