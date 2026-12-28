/**
 * NEAR Intents 1Click: swaps ZEC into USDT on BNB Chain (contributions) and back (refunds).
 *
 * The browser calls 1Click directly (it allows any origin), so no server of ours is ever sent a contributor's Zcash
 * address. We never set a `referral` tag: it would label every Enough of Us swap in the public explorer and make
 * contributions easier to find.
 *
 * API reference: https://docs.near-intents.org/integration/distribution-channels/1click-api/about-1click-api
 */
import { type Address, getAddress } from 'viem';
import {
  ASSET_BSC_USDT,
  ASSET_ZEC,
  ONECLICK_BASE_URL,
  QUOTE_TTL_SECONDS,
  SLIPPAGE_BPS,
  USDT_DECIMALS,
} from './constants';

export type SwapStatus =
  | 'KNOWN_DEPOSIT_TX'
  | 'PENDING_DEPOSIT'
  | 'INCOMPLETE_DEPOSIT'
  | 'PROCESSING'
  | 'SUCCESS'
  | 'REFUNDED'
  | 'FAILED';

export interface QuoteRequest {
  dry: boolean;
  swapType: 'EXACT_INPUT' | 'EXACT_OUTPUT';
  slippageTolerance: number;
  originAsset: string;
  depositType: 'ORIGIN_CHAIN';
  destinationAsset: string;
  amount: string;
  refundTo: string;
  refundType: 'ORIGIN_CHAIN';
  recipient: string;
  recipientType: 'DESTINATION_CHAIN';
  deadline: string;
}

export interface Quote {
  depositAddress?: string;
  depositMemo?: string;
  amountIn: string;
  amountInFormatted: string;
  amountInUsd?: string;
  minAmountIn?: string;
  amountOut: string;
  amountOutFormatted: string;
  amountOutUsd?: string;
  minAmountOut?: string;
  deadline?: string;
  timeWhenInactive?: string;
  timeEstimate: number;
}

export interface QuoteResponse {
  correlationId: string;
  timestamp: string;
  signature: string;
  quoteRequest: QuoteRequest;
  quote: Quote;
}

export interface TransactionDetails {
  hash: string;
  explorerUrl: string;
}

export interface StatusResponse {
  correlationId: string;
  status: SwapStatus;
  updatedAt: string;
  quoteResponse: QuoteResponse;
  swapDetails: {
    amountIn?: string;
    amountInFormatted?: string;
    amountOut?: string;
    amountOutFormatted?: string;
    refundedAmount?: string;
    refundedAmountFormatted?: string;
    originChainTxHashes?: TransactionDetails[];
    destinationChainTxHashes?: TransactionDetails[];
  };
}

export class OneClickError extends Error {
  override name = 'OneClickError';
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
  }
}

export interface OneClickOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Optional partner JWT. Quotes work without one. Never ship one in the browser bundle. */
  apiKey?: string;
}

export class OneClickClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: OneClickOptions = {}) {
    this.baseUrl = (options.baseUrl ?? ONECLICK_BASE_URL).replace(/\/$/, '');
    this.fetchImpl = options.fetch ?? ((...args) => globalThis.fetch(...args));
  }

  quote(request: QuoteRequest): Promise<QuoteResponse> {
    return this.call<QuoteResponse>('POST', '/v0/quote', request);
  }

  status(depositAddress: string): Promise<StatusResponse> {
    return this.call<StatusResponse>('GET', `/v0/status?depositAddress=${encodeURIComponent(depositAddress)}`);
  }

  /** Tells 1Click about a deposit transaction so it doesn't have to wait to notice it. Optional. */
  submitDeposit(txHash: string, depositAddress: string): Promise<StatusResponse> {
    return this.call<StatusResponse>('POST', '/v0/deposit/submit', { txHash, depositAddress });
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.options.apiKey) headers.authorization = `Bearer ${this.options.apiKey}`;
    // Outside a browser, Cloudflare rejects some default clients (error 1010); browsers set their own agent.
    if (typeof window === 'undefined') headers['user-agent'] = 'enough-of-us/0.1';

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (cause) {
      throw new OneClickError('Could not reach the swap service. Check your connection and try again.', 0, cause);
    }
    const text = await response.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // keep the raw text
    }
    if (!response.ok) {
      const message =
        parsed && typeof parsed === 'object' && 'message' in parsed && typeof parsed.message === 'string'
          ? parsed.message
          : `Swap service error (${response.status})`;
      throw new OneClickError(message, response.status, parsed);
    }
    return parsed as T;
  }
}

const isoIn = (now: number, seconds: number) => new Date((now + seconds) * 1000).toISOString();

/**
 * A contribution: shielded ZEC in, exactly `tierUsd` USDT out at the slip's forwarder on BNB Chain. The swap cost is
 * added to the ZEC side; any ZEC not needed goes back to `refundTo`, a fresh shielded address.
 */
export function contributionQuoteRequest(input: {
  tierUsd: number;
  forwarder: Address;
  refundTo: string;
  dry: boolean;
  now: number;
}): QuoteRequest {
  if (!Number.isInteger(input.tierUsd) || input.tierUsd <= 0) throw new RangeError('tier must be whole dollars');
  return {
    dry: input.dry,
    swapType: 'EXACT_OUTPUT',
    slippageTolerance: SLIPPAGE_BPS,
    originAsset: ASSET_ZEC,
    depositType: 'ORIGIN_CHAIN',
    destinationAsset: ASSET_BSC_USDT,
    amount: (BigInt(input.tierUsd) * 10n ** BigInt(USDT_DECIMALS)).toString(),
    refundTo: input.refundTo.trim(),
    refundType: 'ORIGIN_CHAIN',
    recipient: getAddress(input.forwarder),
    recipientType: 'DESTINATION_CHAIN',
    deadline: isoIn(input.now, QUOTE_TTL_SECONDS),
  };
}

/**
 * A refund: exactly the USDT the slip signs for in, ZEC out to a fresh shielded address. If the swap fails, 1Click
 * returns the USDT to the slip's forwarder, where the slip can sweep it back into the pot and try again.
 */
export function refundQuoteRequest(input: {
  amount: bigint;
  recipient: string;
  forwarder: Address;
  dry: boolean;
  now: number;
}): QuoteRequest {
  if (input.amount <= 0n) throw new RangeError('nothing to refund');
  return {
    dry: input.dry,
    swapType: 'EXACT_INPUT',
    slippageTolerance: SLIPPAGE_BPS,
    originAsset: ASSET_BSC_USDT,
    depositType: 'ORIGIN_CHAIN',
    destinationAsset: ASSET_ZEC,
    amount: input.amount.toString(),
    refundTo: getAddress(input.forwarder),
    refundType: 'ORIGIN_CHAIN',
    recipient: input.recipient.trim(),
    recipientType: 'DESTINATION_CHAIN',
    deadline: isoIn(input.now, QUOTE_TTL_SECONDS),
  };
}

export const isFinalStatus = (status: SwapStatus): boolean =>
  status === 'SUCCESS' || status === 'REFUNDED' || status === 'FAILED';

/** What a swap status means, for the person waiting on it. */
export function describeSwapStatus(status: SwapStatus, direction: 'in' | 'out'): string {
  switch (status) {
    case 'PENDING_DEPOSIT':
      return direction === 'in' ? 'Waiting for your ZEC to arrive.' : 'Waiting for the fund to send your refund.';
    case 'KNOWN_DEPOSIT_TX':
      return 'Payment seen. Waiting for it to confirm.';
    case 'INCOMPLETE_DEPOSIT':
      return direction === 'in'
        ? 'Less arrived than the price needs. It will be sent back to your return address after the deadline.'
        : 'Less arrived than the price needs. It will go back to your slip after the deadline.';
    case 'PROCESSING':
      return direction === 'in' ? 'Swapping your ZEC for USDT on BNB Chain.' : 'Swapping USDT back to ZEC.';
    case 'SUCCESS':
      return direction === 'in' ? 'Arrived on BNB Chain.' : 'Sent to your shielded address.';
    case 'REFUNDED':
      return direction === 'in'
        ? 'The swap could not complete, so your ZEC went back to your return address.'
        : 'The swap could not complete, so the USDT went back to your slip. You can try the refund again.';
    case 'FAILED':
      return direction === 'in'
        ? 'The swap failed. Your ZEC should go back to your return address. Check that it arrives before you try again.'
        : 'The swap failed. The USDT should go back to your slip. Check again in a few minutes.';
  }
}
