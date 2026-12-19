// Wallet pages listen for this event to refresh public balances after a
// transaction or when the user taps the refresh button.

export const WALLET_REFRESH_EVENT = 'liberswap:wallet-refresh'

export function notifyWalletRefresh(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(WALLET_REFRESH_EVENT))
}
