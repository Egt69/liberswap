// Custom wagmi connector for Liber Wallet. Transactions become ERC-4337 v0.7
// UserOperations signed with the hybrid ECDSA + ML-DSA-44 rule.

import { createConnector } from 'wagmi'
import {
  concatHex,
  createPublicClient,
  decodeFunctionData,
  defineChain,
  erc20Abi,
  formatUnits,
  hashMessage,
  hashTypedData,
  hexToBytes,
  http,
  parseAbi,
  toHex,
  type Address,
  type Hex,
} from 'viem'
import deploymentsJson from '../../../../deployments/qms-testnet.json'
import { ADDR } from '../addresses'
import { chainRpc } from '../bundler'
import * as core from './core'
import { requestApproval } from './approval'
import { requestPassword } from './passwordGate'
import { getTokens } from './tokens'
import { buildAndSendUserOperation } from './userOperation'
import { smartAccountAddress } from './accountAddress'

const MAX_UINT = (1n << 256n) - 1n
const deployment = deploymentsJson as unknown as { chainId: number; rpcUrl: string; explorerUrl: string }
const CHAIN_ID = deployment.chainId
const RPC_URL = deployment.rpcUrl
const qmsTestnet = defineChain({
  id: CHAIN_ID,
  name: 'QMS Testnet',
  nativeCurrency: { name: 'QMS', symbol: 'QMS', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  blockExplorers: { default: { name: 'QMSScan', url: deployment.explorerUrl } },
  testnet: true,
})
const publicClient = createPublicClient({ chain: qmsTestnet, transport: http(RPC_URL) })

const TOKEN_SYMBOLS: Record<string, string> = {
  [ADDR.kusdc.toLowerCase()]: 'kUSDC',
  [ADDR.kusdt.toLowerCase()]: 'kUSDT',
  ...(ADDR.weth ? { [ADDR.weth.toLowerCase()]: 'QMS' } : {}),
}

type Store = {
  getItem<T>(key: string): T | undefined
  setItem<T>(key: string, value: T): void
  removeItem(key: string): void
}

type ConnectedAccount = {
  /** Smart-account (receive) address shown in wagmi. */
  address: Address
  /** `walletId:index` used by core to select the matching keys. */
  accountId: string
  label: string
  ecdsaOwner: Address
  mlPublicKey: Hex
}

let connectedAccounts: ConnectedAccount[] = []
let connectorStore: Store | undefined

async function accountsForState(state: core.PublicWalletState): Promise<ConnectedAccount[]> {
  const activeWalletId = state.activeAccountId?.split(':')[0]
  const infos = (state.wallets.find((wallet) => wallet.id === activeWalletId)?.accounts ?? [])
    .filter((item) => item.ecdsaAddress && item.mlPublicKeyHex)
  if (!infos.length) return []
  const entries = await Promise.all(
    infos.map(async (info) => ({
      address: (info.smartAccountAddress as Address | undefined) ??
        await smartAccountAddress(info.ecdsaAddress as Address, info.mlPublicKeyHex as Hex),
      accountId: info.id,
      label: info.label,
      ecdsaOwner: info.ecdsaAddress as Address,
      mlPublicKey: info.mlPublicKeyHex as Hex,
    })),
  )
  const activeIndex = entries.findIndex((item) => item.accountId === state.activeAccountId)
  if (activeIndex > 0) entries.unshift(entries.splice(activeIndex, 1)[0])
  return entries
}

/** Names for the connect-time address picker. */
export function liberAccountLabels(): Record<string, string> {
  return Object.fromEntries(connectedAccounts.map((account) => [account.address.toLowerCase(), account.label]))
}

/** Address currently first in the wagmi connection. */
export function liberActiveAddress(): Address | null {
  return connectedAccounts[0]?.address ?? null
}

/** Select one of the wallet's addresses as the active signing account. */
export async function chooseLiberAccount(address: string): Promise<void> {
  const target = connectedAccounts.find((item) => item.address.toLowerCase() === address.toLowerCase())
  if (!target) throw new Error('Unknown Liber Wallet address.')
  const state = core.getState()
  if (state.activeAccountId !== target.accountId) await core.selectAccount(target.accountId)
  connectedAccounts = [target, ...connectedAccounts.filter((item) => item !== target)]
  connectorStore?.setItem('accounts', connectedAccounts.map((item) => item.address))
}

function readAccounts(): readonly Address[] {
  if (connectedAccounts.length) return connectedAccounts.map((item) => item.address)
  return connectorStore?.getItem<Address[]>('accounts') ?? []
}

async function signerFor(address?: string): Promise<{ account: ConnectedAccount; ecdsa: Address; ml: Hex }> {
  if (!connectedAccounts.length) throw new Error('Liber Wallet is not connected.')
  const requested = address?.toLowerCase()
  const target = requested
    ? connectedAccounts.find((item) => item.address.toLowerCase() === requested)
    : connectedAccounts[0]
  if (!target) throw new Error('The requested address is not connected. Reconnect and choose it again.')
  // core keeps only one set of keys in memory, so activate the chosen address.
  const state = core.getState()
  if (state.activeAccountId !== target.accountId) await core.selectAccount(target.accountId)
  const fresh = core.getState()
  if (!fresh.ecdsaAddress || !fresh.mlPublicKeyHex) throw new Error('Liber Wallet is locked.')
  return {
    account: target,
    ecdsa: fresh.ecdsaAddress as Address,
    ml: fresh.mlPublicKeyHex as Hex,
  }
}

async function hybridSignature(hash: Hex, address?: string): Promise<Hex> {
  await signerFor(address)
  const ecdsaSig = await core.signEcdsaDigest(hexToBytes(hash))
  const mlSig = await core.signMlDigest(hexToBytes(hash))
  return concatHex([ecdsaSig, toHex(mlSig)])
}

async function feeText(): Promise<string> {
  try {
    const block = await publicClient.getBlock({ blockTag: 'latest' })
    const base = block.baseFeePerGas ?? 0n
    const wei = 12_000_000n * (base * 2n + 2_000_000_000n)
    return `${formatUnits(wei, 18).slice(0, 10)} QMS`
  } catch {
    return 'Estimated at send time'
  }
}

function approvalDetails(to: Address | undefined, data: Hex | undefined) {
  if (!to || !data?.startsWith('0x095ea7b3')) return undefined
  try {
    const decoded = decodeFunctionData({ abi: erc20Abi, data })
    const spender = String(decoded.args[0])
    const amount = BigInt(decoded.args[1] ?? 0n)
    const decimals = getTokens().find((token) => token.address.toLowerCase() === to.toLowerCase())?.decimals ?? 18
    return {
      token: TOKEN_SYMBOLS[to.toLowerCase()] ?? to,
      spender,
      amount: formatUnits(amount, decimals),
      unlimited: amount === MAX_UINT,
    }
  } catch {
    return undefined
  }
}

const callAbi = parseAbi([
  'function transfer(address to, uint256 value)',
  'function approve(address spender, uint256 value)',
  'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline)',
  'function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
  'function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
])

function tokenAmount(address: string, value: bigint): string {
  if (value === MAX_UINT) return 'Unlimited'
  const decimals = getTokens().find((token) => token.address.toLowerCase() === address.toLowerCase())?.decimals ?? 18
  return formatUnits(value, decimals)
}

function describeCall(to: Address | undefined, data: Hex, value: bigint): { functionName: string; details: string[] } {
  const details: string[] = []
  if (!to) return { functionName: 'Unknown call', details: ['No target address'] }
  try {
    const decoded = decodeFunctionData({ abi: callAbi, data })
    const args = decoded.args as readonly unknown[]
    if (decoded.functionName === 'transfer') {
      details.push(`To ${String(args[0])}`)
      details.push(`Amount ${tokenAmount(to, (args[1] as bigint | undefined) ?? 0n)}`)
    } else if (decoded.functionName === 'approve') {
      details.push(`Spender ${String(args[0])}`)
      details.push(`Amount ${tokenAmount(to, (args[1] as bigint | undefined) ?? 0n)}`)
    } else if (decoded.functionName.startsWith('swap')) {
      const nativeIn = decoded.functionName === 'swapExactETHForTokens'
      const minOut = ((nativeIn ? args[0] : args[1]) as bigint | undefined) ?? 0n
      const path = (nativeIn ? args[1] : args[2]) as string[] | undefined
      const recipient = String((nativeIn ? args[2] : args[3]) ?? '')
      const deadline = String((nativeIn ? args[3] : args[4]) ?? '')
      details.push(`Minimum out ${tokenAmount(path?.[path.length - 1] ?? to, minOut)}`)
      details.push(`Recipient ${recipient}`)
      details.push(`Path ${path?.map((p) => p.slice(0, 8)).join(' → ') ?? '—'}`)
      details.push(`Deadline ${deadline}`)
    } else {
      details.push(`Selector ${data.slice(0, 10)}`)
      details.push(`Calldata ${(data.length - 2) / 2} bytes`)
    }
  } catch {
    details.push(`Selector ${data.slice(0, 10)}`)
    details.push(`Calldata ${(data.length - 2) / 2} bytes`)
  }
  if (value > 0n) details.push(`Value ${formatUnits(value, 18)} QMS`)
  return { functionName: 'Contract call', details }
}

export const liberWalletConnector = createConnector(({ storage, emitter }) => {
  const store = storage as Store | undefined
  connectorStore = store
  let syncVersion = 0

  // Keep wagmi in sync when the wallet page selects an address, adds an
  // address, or unlocks a different wallet. This prevents a stale address
  // from being used for reads while another account signs the transaction.
  async function syncAccounts(): Promise<void> {
    if (!connectedAccounts.length) return
    const version = ++syncVersion
    const entries = await accountsForState(core.getState())
    if (version !== syncVersion || !connectedAccounts.length || !entries.length) return
    const previous = connectedAccounts.map((item) => item.address).join(',')
    connectedAccounts = entries
    const addresses = entries.map((item) => item.address)
    store?.setItem('accounts', addresses)
    if (addresses.join(',') !== previous) emitter.emit('change', { accounts: addresses })
  }

  core.subscribe(() => {
    void syncAccounts().catch(() => {
      // Keep the last confirmed public account list if an RPC read fails.
    })
  })

  function provider() {
    return {
      async request({ method, params }: { method: string; params?: unknown[] }) {
        const args = (params ?? []) as any[]

        if (method === 'eth_chainId') return toHex(CHAIN_ID)
        if (method === 'eth_accounts') return readAccounts()
        if (method === 'net_version') return String(CHAIN_ID)

        if (method === 'personal_sign' || method === 'eth_sign') {
          const message = typeof args[0] === 'string' ? args[0] : new TextDecoder().decode(hexToBytes(args[0]))
          const signer = await signerFor(String(args[1] ?? liberActiveAddress() ?? ''))
          const hash = hashMessage(message)
          const approved = await requestApproval({
            action: 'Sign message',
            destination: signer.account.address,
            message: message.length > 800 ? `${message.slice(0, 800)}…` : message,
            notes: ['Signing with the hybrid account. No funds move.'],
          })
          if (!approved) throw new Error('Signature request rejected.')
          if (!(await requestPassword())) throw new Error('Password verification cancelled. Nothing was signed.')
          return hybridSignature(hash, signer.account.address)
        }

        if (method === 'eth_signTypedData_v4') {
          const typed = typeof args[1] === 'string' ? JSON.parse(args[1]) : args[1]
          const domainChain = typed?.domain?.chainId
          if (domainChain !== undefined && BigInt(domainChain) !== BigInt(CHAIN_ID)) {
            throw new Error(`Typed-data chainId ${domainChain} does not match QMS Testnet (${CHAIN_ID}).`)
          }
          const signer = await signerFor(String(args[0] ?? liberActiveAddress() ?? ''))
          const hash = hashTypedData(typed)
          const rawTyped = JSON.stringify(typed, null, 2)
          const approved = await requestApproval({
            action: 'Sign typed data',
            destination: signer.account.address,
            message: rawTyped.length > 1200 ? `${rawTyped.slice(0, 1200)}…` : rawTyped,
            notes: [`Domain chainId: ${domainChain ?? 'not set'} (expected ${CHAIN_ID}).`],
          })
          if (!approved) throw new Error('Signature request rejected.')
          if (!(await requestPassword())) throw new Error('Password verification cancelled. Nothing was signed.')
          return hybridSignature(hash, signer.account.address)
        }

        if (method === 'eth_sendTransaction') {
          const tx = args[0] ?? {}
          const to = String(tx.to ?? '') as Address
          const value = BigInt(tx.value ?? 0)
          const data = (tx.data ?? '0x') as Hex
          const signer = await signerFor(String(tx.from ?? liberActiveAddress() ?? ''))
          const approved = await requestApproval({
            action: 'Send transaction',
            destination: to,
            amount: `${formatUnits(value, 18)} QMS`,
            fee: await feeText(),
            approval: approvalDetails(to, data),
            call: describeCall(to, data, value),
            notes: [`Sending from ${signer.account.label}. Submitted as one UserOperation.`],
          })
          if (!approved) throw new Error('Transaction rejected.')
          const { hash } = await buildAndSendUserOperation({
            client: publicClient,
            account: signer.account.address,
            factory: ADDR.hybridFactory!,
            entryPoint: ADDR.entryPointV07!,
            ecdsaOwner: signer.ecdsa,
            mlPublicKey: signer.ml,
            target: to,
            value,
            data,
          })
          return hash
        }

        return chainRpc(method, args)
      },
    }
  }

  return {
    id: 'liberWallet',
    name: 'Liber Wallet',
    type: 'hybrid-smart-account',
    icon: '/liber-wallet-logo.png',
    setup: async () => {},
    connect: async () => {
      const state = core.getState()
      if (!state.ecdsaAddress || !state.mlPublicKeyHex) {
        throw new Error('Unlock Liber Wallet before connecting it.')
      }
      syncVersion += 1
      const entries = await accountsForState(state)
      if (!entries.length) throw new Error('No address is available. Add one in the wallet first.')
      connectedAccounts = entries
      const addresses = entries.map((item) => item.address)
      store?.setItem('accounts', addresses)
      return { accounts: addresses, chainId: CHAIN_ID } as never
    },
    disconnect: async () => {
      syncVersion += 1
      connectedAccounts = []
      store?.removeItem('accounts')
    },
    getAccounts: async () => readAccounts(),
    getChainId: async () => CHAIN_ID,
    getProvider: async () => provider(),
    isAuthorized: async () => Boolean(core.getState().ecdsaAddress && connectedAccounts.length > 0),
    switchChain: async ({ chainId }) => {
      if (chainId !== CHAIN_ID) throw new Error('Liber Wallet only supports QMS Testnet.')
      return qmsTestnet
    },
    onAccountsChanged: () => {},
    onChainChanged: () => {},
    onDisconnect: () => {},
  }
})
