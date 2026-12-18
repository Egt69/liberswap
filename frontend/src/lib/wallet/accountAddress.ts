import { createPublicClient, defineChain, http, type Address, type Hex, type PublicClient } from 'viem'
import deploymentsJson from '../../../../deployments/qms-testnet.json'
import { ADDR } from '../addresses'
import { counterfactualAddress } from './userOperation'

const deployment = deploymentsJson as unknown as {
  chainId: number
  rpcUrl: string
  explorerUrl: string
}

// Keep this module independent from lib/chain.ts: the connector imports this
// helper, while chain.ts imports the connector. Importing chain.ts here would
// create a circular module dependency.
const qmsTestnet = defineChain({
  id: deployment.chainId,
  name: 'QMS Testnet',
  nativeCurrency: { name: 'QMS', symbol: 'QMS', decimals: 18 },
  rpcUrls: { default: { http: [deployment.rpcUrl] } },
  blockExplorers: { default: { name: 'QMSScan', url: deployment.explorerUrl } },
  testnet: true,
})
let client: PublicClient | undefined
const cache = new Map<string, Promise<Address>>()

function getClient(): PublicClient {
  if (!client) client = createPublicClient({ chain: qmsTestnet, transport: http(deployment.rpcUrl) })
  return client
}

/** Resolve and cache the public smart-account address for a hybrid key pair. */
export function smartAccountAddress(ecdsaOwner: Address, mlPublicKey: Hex): Promise<Address> {
  if (!ADDR.hybridFactory) return Promise.reject(new Error('Smart-account factory is not configured.'))
  const key = `${ecdsaOwner.toLowerCase()}:${mlPublicKey.toLowerCase()}`
  const cached = cache.get(key)
  if (cached) return cached
  const request = counterfactualAddress(getClient(), ADDR.hybridFactory, ecdsaOwner, mlPublicKey).catch((error) => {
    cache.delete(key)
    throw error
  })
  cache.set(key, request)
  return request
}
