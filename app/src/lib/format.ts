/** Display helpers. Money is always bigint until the last moment. */
import { USDT_DECIMALS } from './constants';

/**
 * Text a stranger wrote, safe to show as one run. Unicode has invisible characters that make a line read backwards or
 * swallow what follows it, so a fund's title could be made to say something else. Ordinary right-to-left text is kept.
 */
export function plainText(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').trim();
}

/** "$1,234.56". Rounds down to the cent, so the page never shows more than the pot holds. */
export function formatUsd(amount: bigint, decimals = USDT_DECIMALS): string {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const cents = decimals >= 2 ? abs / 10n ** BigInt(decimals - 2) : abs * 10n ** BigInt(2 - decimals);
  const dollars = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}$${dollars}.${(cents % 100n).toString().padStart(2, '0')}`;
}

/** "$5" for whole dollars, otherwise "$5.25". */
export function formatUsdShort(amount: bigint, decimals = USDT_DECIMALS): string {
  const full = formatUsd(amount, decimals);
  return full.endsWith('.00') ? full.slice(0, -3) : full;
}

/** "0.0166236" as "0.01662360": every ZEC amount in a column gets the same eight decimals. */
export function alignZec(amount: string): string {
  const [whole, fraction = ''] = amount.split('.');
  return `${whole}.${fraction.padEnd(8, '0')}`;
}

/** "2 days 3 h left", "14 min left", "ended". */
export function formatTimeLeft(deadline: number, now: number): string {
  const left = deadline - now;
  if (left <= 0) return 'ended';
  const days = Math.floor(left / 86_400);
  const hours = Math.floor((left % 86_400) / 3600);
  const minutes = Math.floor((left % 3600) / 60);
  if (days > 0) return `${days} day${days === 1 ? '' : 's'}${hours ? ` ${hours} h` : ''} left`;
  if (hours > 0) return `${hours} h${minutes ? ` ${minutes} min` : ''} left`;
  if (minutes > 0) return `${minutes} min left`;
  return 'less than a minute left';
}

/** "under a minute", "about 1 minute", "about 8 minutes": for a swap's expected duration in seconds. */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return 'under a minute';
  const minutes = Math.round(seconds / 60);
  return `about ${minutes} minute${minutes === 1 ? '' : 's'}`;
}

export function formatDateTime(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function shortHex(value: string, keep = 4): string {
  return value.length <= keep * 2 + 3 ? value : `${value.slice(0, keep + 2)}…${value.slice(-keep)}`;
}

export const bscscan = {
  tx: (hash: string) => `https://bscscan.com/tx/${hash}`,
  address: (address: string) => `https://bscscan.com/address/${address}`,
};

/** A public Zcash block explorer; URL format checked 30 Dec 2026. */
export const zcashExplorer = {
  tx: (txid: string) => `https://zecblock.com/tx/${txid}`,
};

/** NEAR Intents' public explorer: one page per swap, keyed by deposit address (checked 22 Dec 2026). */
export const swapExplorer = (depositAddress: string) =>
  `https://explorer.near-intents.org/transactions/${encodeURIComponent(depositAddress)}`;
