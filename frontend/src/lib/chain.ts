import { createConfig, http } from 'wagmi'
import { injected } from 'wagmi/connectors'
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
  // EIP-6963 discovery would add a second connector for every installed
  // wallet (Rabby, OKX, Phantom, SubWallet, ...). The picker below lists an
  // explicit, curated set instead so wallets never appear twice.
  multiInjectedProviderDiscovery: false,
  connectors: [
    liberWalletConnector,
    injected({
      target: {
        id: 'metaMask',
        name: 'MetaMask',
        provider(window: any) {
          const eth = window?.ethereum
          // MetaMask exposes the other injected wallets in `providers` when
          // several extensions share the page.
          const candidates = [eth, ...(Array.isArray(eth?.providers) ? eth.providers : [])]
          return candidates.find(
            (p: any) =>
              p?.isMetaMask && !p.isRabby && !p.isOKXWallet && !p.isOkxWallet && !p.isBraveWallet,
          )
        },
      },
    }),
    injected({
      shimDisconnect: false,
      target: {
        id: 'rabby',
        name: 'Rabby Wallet',
        provider(window: any) {
          const eth = window?.ethereum
          if (eth?.isRabby) return eth
          return window?.rabby?.ethereum
        },
      },
    }),
    injected({
      shimDisconnect: false,
      target: {
        id: 'okxWallet',
        name: 'OKX Wallet',
        provider(window: any) {
          const eth = window?.ethereum
          if (eth?.isOKXWallet || eth?.isOkxWallet) return eth
          return window?.okxwallet?.ethereum
        },
      },
    }),
    injected(),
  ],
  transports: {
    [qmsTestnet.id]: http(RPC_URL),
  },
})
