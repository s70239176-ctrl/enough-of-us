/**
 * Facts the app depends on. Each was checked against its source on 22 Dec 2026.
 */
import type { Address } from 'viem';

/** BNB Smart Chain mainnet. */
export const BSC_CHAIN_ID = 56;
/** Tether USD on BNB Chain (BEP-20, 18 decimals; confirmed with eth_call decimals()). */
export const BSC_USDT: Address = '0x55d398326f99059fF775485246999027B3197955';
export const USDT_DECIMALS = 18;
export const ZEC_DECIMALS = 8;

/** Contribution sizes, in US dollars. $5 is the smallest that returns about 95% on a refund (fixed ~$0.20 swap cost). */
export const TIERS_USD = [5, 10, 25] as const;
export type TierUsd = (typeof TIERS_USD)[number];

/** What a contribution costs and a refund returns, in US dollars of ZEC: live 1Click quotes, 22 Dec 2026, 15:54 UTC. */
export const MEASURED_COSTS = [
  { tier: 5, pays: '5.07', returned: '4.76' },
  { tier: 10, pays: '10.13', returned: '9.72' },
  { tier: 25, pays: '25.32', returned: '24.60' },
] as const;

/** Goal limits the factory is deployed with, in US dollars. Low on purpose while the contracts are unaudited. */
export const MIN_GOAL_USD = 1;
export const MAX_GOAL_USD = 100;
/** The relayer pays gas to move at least this much; every contribution tier is well above it. */
export const MIN_RELAYED_SWEEP_USD = 1;
/**
 * Amounts below this are dust. Slip addresses are public, so anyone can send one a speck of USDT; the app ignores it
 * instead of letting it stand between a contributor and their refund. (1Click can't swap amounts this small anyway.)
 */
export const DUST = BigInt(MIN_RELAYED_SWEEP_USD) * 10n ** BigInt(USDT_DECIMALS);

/** NEAR Intents 1Click swap API. CORS allows any origin, so the browser calls it directly. */
export const ONECLICK_BASE_URL = 'https://1click.chaindefuser.com';
export const ASSET_ZEC = 'nep141:zec.omft.near';
export const ASSET_BSC_USDT = 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near';

/** Swap slippage tolerance in basis points. */
export const SLIPPAGE_BPS = 100;
/** How long a 1Click deposit address stays valid when we ask for one. */
export const QUOTE_TTL_SECONDS = 60 * 60;
/** A refund signature expires well before its deposit address does, leaving 1Click time to see the deposit. */
export const REFUND_SIGNATURE_TTL_SECONDS = 30 * 60;
/** ZEC to BNB Chain takes about 8 minutes, so the app stops new contributions this close to the deadline. */
export const CONTRIBUTION_CUTOFF_SECONDS = 20 * 60;
/** How long a new fund can stay open. Each must outlast the cutoff above, or the fund could never accept money. */
export const FUND_DURATIONS = [
  { label: '1 hour (for a quick test)', seconds: 3_600 },
  { label: '1 day', seconds: 86_400 },
  { label: '3 days', seconds: 3 * 86_400 },
  { label: '1 week', seconds: 7 * 86_400 },
  { label: '30 days', seconds: 30 * 86_400 },
] as const;
/** ZEC that arrived this recently can be matched to its source by timing, so the app warns. */
export const RECENT_ARRIVAL_SECONDS = 24 * 60 * 60;

/** 0.0001 BNB. At 0.05 gwei that pays for about eight contributions; below it, the site stops taking new ones. */
export const MIN_RELAYER_BALANCE_WEI = 10n ** 14n;

/**
 * A payment the swap service hasn't seen after this long has probably failed. Noir Wallet cancels one that five Zcash
 * blocks pass without including, which took a little over two minutes on 30 Dec 2026.
 */
export const PAYMENT_OVERDUE_SECONDS = 5 * 60;
