/**
 * Paying from shielded ZEC.
 *
 * Two ways to pay, one interface:
 *  - NoirWallet, through Rhea's official adapter (@rhea-finance/zcash-wallet-adapter). The payment is always
 *    funded from the shielded pool (`fundingSource: 'shielded'`), so no transparent address of the contributor's
 *    ever appears on the Zcash chain.
 *  - Any other Zcash wallet, by scanning a ZIP-321 payment request (QR code) or copying the address and amount.
 */
import { NoirZcashWalletAdapter, type NoirZcashProvider } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import type { ZcashTransactionHistoryEntry } from '@rhea-finance/zcash-wallet-adapter/core';
import { RECENT_ARRIVAL_SECONDS, ZEC_DECIMALS } from './constants';

/** Formats zatoshis as the decimal ZEC string wallets expect: at most 8 decimals, no trailing zeros. */
export function formatZec(zats: bigint): string {
  if (zats < 0n) throw new RangeError('negative amount');
  const unit = 10n ** BigInt(ZEC_DECIMALS);
  const whole = zats / unit;
  const fraction = (zats % unit).toString().padStart(ZEC_DECIMALS, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

/** A ZIP-321 payment request for any Zcash wallet. */
export function paymentRequestUri(address: string, zats: bigint): string {
  return `zcash:${address}?amount=${formatZec(zats)}`;
}

export interface ShieldedAccount {
  label: string;
  shieldedAddress: string;
}

export interface NoirWallet {
  readonly kind: 'noir';
  isInstalled(): Promise<boolean>;
  connect(): Promise<ShieldedAccount[]>;
  /** Pays from the shielded pool. Resolves to the Zcash transaction id. */
  pay(to: string, zats: bigint): Promise<string>;
  /** When shielded ZEC most recently arrived in the wallet, if within the warning window. */
  recentArrival(nowSeconds: number): Promise<number | null>;
  disconnect(): Promise<void>;
}

const INCOMING = /^(receive|received|incoming|in|deposit|shield(ed)?_?in)$/i;

/** Normalises history timestamps, which providers report in seconds or milliseconds. */
export function toSeconds(timestamp: number): number {
  return timestamp > 1e12 ? Math.floor(timestamp / 1000) : Math.floor(timestamp);
}

/** Finds the latest incoming payment inside the warning window (24 hours by default). */
export function latestRecentArrival(
  history: readonly ZcashTransactionHistoryEntry[],
  nowSeconds: number,
  windowSeconds = RECENT_ARRIVAL_SECONDS,
): number | null {
  let latest: number | null = null;
  for (const entry of history) {
    if (!INCOMING.test(entry.type)) continue;
    const at = toSeconds(entry.timestamp);
    if (nowSeconds - at > windowSeconds || at > nowSeconds + 300) continue;
    if (latest === null || at > latest) latest = at;
  }
  return latest;
}

export function createNoirWallet(options: { provider?: NoirZcashProvider } = {}): NoirWallet {
  const adapter = new NoirZcashWalletAdapter({ network: 'mainnet', ...(options.provider ? { provider: options.provider } : {}) });
  return {
    kind: 'noir',
    isInstalled: () => adapter.detect(),
    async connect() {
      const connection = await adapter.connect();
      const accounts = connection.accounts.length
        ? connection.accounts.map((a) => ({ label: a.label, shieldedAddress: a.addresses.shielded }))
        : [{ label: 'Account', shieldedAddress: connection.shielded }];
      return accounts.filter((a) => a.shieldedAddress);
    },
    pay(to, zats) {
      return adapter.signAndSendTransaction({ to, amount: formatZec(zats), fundingSource: 'shielded' });
    },
    async recentArrival(nowSeconds) {
      try {
        return latestRecentArrival(await adapter.getTransactionHistory(), nowSeconds);
      } catch {
        return null; // history is a courtesy check; never block a payment on it
      }
    },
    disconnect: () => adapter.disconnect(),
  };
}
