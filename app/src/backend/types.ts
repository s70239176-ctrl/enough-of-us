import type { Address, Hex } from 'viem';
import type { PotParams, createPotTypedData } from '../lib/eip712';
import type { SwapStatus } from '../lib/oneclick';
import type { LedgerLine, PotSummary, SlipPosition } from '../lib/pot';

export type Mode = 'live' | 'local' | 'practice';

/** How the contributor pays the ZEC side. */
export type PaymentMethod = 'noir' | 'qr' | 'simulated';

export interface SwapQuote {
  depositAddress: string;
  amountIn: bigint;
  amountInFormatted: string;
  amountInUsd?: string;
  amountOut: bigint;
  amountOutFormatted: string;
  amountOutUsd?: string;
  /** ISO time after which the deposit address stops working. */
  deadline: string;
  timeEstimate: number;
  correlationId: string;
  signature: string;
  refundTo: string;
  recipient: string;
}

export interface Estimate {
  amountFormatted: string;
  usd?: string;
  timeEstimate: number;
}

export interface SwapProgress {
  status: SwapStatus;
  /** Link to the delivering transaction, when the swap service reports one. */
  deliveredUrl?: string;
}

export interface FeaturedPot {
  address: Address;
  label: string;
  story?: string;
}

export interface PracticeControls {
  /** Moves practice time to just after this pot's deadline. */
  fastForwardTo(pot: Address): void;
  /** Practice contributors fill the rest of the goal. */
  fillGoal(pot: Address): Promise<void>;
  /** Makes a swap that hasn't been paid yet fail once it is, and send the money back the way 1Click does. */
  failSwap(depositAddress: string): void;
  reset(): void;
  /** Seconds practice time is ahead of real time. */
  offset(): number;
}

/** A call to put to the contracts without sending it, so nothing moves and nobody pays gas. */
export type TrialCall =
  | { kind: 'release'; pot: Address }
  | { kind: 'initialize'; pot: Address; terms: Pick<PotSummary, 'token' | 'payee' | 'goal' | 'deadline' | 'title' | 'details'> }
  | { kind: 'refund'; pot: Address; slip: Address; to: Address; amount: bigint; expiry: bigint; signature: Hex }
  | { kind: 'createPot'; params: PotParams; signature: Hex };

/** What the contracts said: they would carry the call out, or they refuse it with one of their own named errors. */
export type TrialAnswer = { accepted: true } | { accepted: false; error: string };

export interface Backend {
  readonly mode: Mode;
  readonly chainId: number;
  /** Shown on every screen: where the money lives. */
  readonly networkLabel: string;
  readonly paymentMethods: readonly PaymentMethod[];
  /** Null when usable; otherwise why not (e.g. contracts not deployed yet). */
  readonly unavailableReason: string | null;
  readonly practice?: PracticeControls;

  /** Unix seconds (practice mode can be fast-forwarded). */
  now(): number;
  /** Subscribe to changes this backend makes itself (practice state). Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;

  featuredPots(): Promise<FeaturedPot[]>;
  pot(address: Address): Promise<PotSummary>;
  ledger(address: Address, length: number): Promise<LedgerLine[]>;
  position(pot: Address, slip: Address): Promise<SlipPosition>;
  forwarderOf(pot: Address, slip: Address): Address;
  /** USDT that has arrived at the slip's forwarder but isn't in the pot yet. */
  waiting(pot: Address, slip: Address): Promise<bigint>;

  estimateContribution(tierUsd: number): Promise<Estimate>;
  quoteContribution(input: { pot: Address; slip: Address; tierUsd: number; refundTo: string }): Promise<SwapQuote>;
  swapStatus(depositAddress: string): Promise<SwapProgress>;
  /** Practice and local test modes only: pretend the ZEC payment was made. */
  simulatePayment?(depositAddress: string): Promise<void>;

  sweep(pot: Address, slip: Address): Promise<Hex | null>;
  release(pot: Address): Promise<Hex | null>;

  estimateRefund(amount: bigint): Promise<Estimate>;
  quoteRefund(input: { pot: Address; slip: Address; amount: bigint; recipient: string }): Promise<SwapQuote>;
  submitRefund(input: {
    pot: Address;
    slip: Address;
    to: Address;
    amount: bigint;
    expiry: bigint;
    signature: Hex;
    depositAddress: string;
  }): Promise<Hex | null>;

  /**
   * Asks whether a call from `from` would succeed right now. Throws unless the contracts themselves answered: a network
   * failure must never pass for a refusal.
   */
  tryCall(call: TrialCall, from: Address): Promise<TrialAnswer>;

  /** Typed data the payee signs to create a pot here. */
  createPotRequest(params: PotParams): { typedData: ReturnType<typeof createPotTypedData>; pot: Address };

  txUrl(hash: Hex): string | null;
  addressUrl(address: Address): string | null;
}

/** The address in the link isn't a fund this site's factory made. */
export class NotOurFundError extends Error {
  override name = 'NotOurFundError';
  constructor() {
    super('This site’s contracts didn’t create a fund at this address. Don’t pay into it. Check the link with whoever sent it.');
  }
}
