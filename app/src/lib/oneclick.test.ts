import { describe, expect, it, vi } from 'vitest';
import {
  OneClickClient,
  OneClickError,
  contributionQuoteRequest,
  describeSwapStatus,
  isFinalStatus,
  refundQuoteRequest,
  type SwapStatus,
} from './oneclick';

const FORWARDER = '0x6a31cb5ca3e31b5c080e6e0c4efe9ab134f39917';
const ZADDR = 'u1example';
const NOW = 1_766_000_000;

describe('request builders', () => {
  it('builds a contribution as exact USDT out, unused ZEC back to the fresh address', () => {
    expect(contributionQuoteRequest({ tierUsd: 5, forwarder: FORWARDER, refundTo: ` ${ZADDR}\n`, dry: false, now: NOW })).toEqual({
      dry: false,
      swapType: 'EXACT_OUTPUT',
      slippageTolerance: 100,
      originAsset: 'nep141:zec.omft.near',
      depositType: 'ORIGIN_CHAIN',
      destinationAsset: 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near',
      amount: '5000000000000000000',
      refundTo: ZADDR,
      refundType: 'ORIGIN_CHAIN',
      recipient: '0x6A31Cb5CA3e31B5C080E6e0c4efE9Ab134f39917',
      recipientType: 'DESTINATION_CHAIN',
      deadline: '2025-12-17T20:33:20.000Z',
    });
  });

  it('builds a refund as exact USDT in, failures back to the slip forwarder', () => {
    const request = refundQuoteRequest({ amount: 5n * 10n ** 18n, recipient: ZADDR, forwarder: FORWARDER, dry: true, now: NOW });
    expect(request).toMatchObject({
      dry: true,
      swapType: 'EXACT_INPUT',
      originAsset: 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near',
      destinationAsset: 'nep141:zec.omft.near',
      amount: '5000000000000000000',
      refundTo: '0x6A31Cb5CA3e31B5C080E6e0c4efE9Ab134f39917',
      recipient: ZADDR,
    });
  });

  it('never tags swaps with a referral that would make them findable', () => {
    const request = contributionQuoteRequest({ tierUsd: 10, forwarder: FORWARDER, refundTo: ZADDR, dry: true, now: NOW });
    expect(Object.keys(request)).not.toContain('referral');
    expect(Object.keys(request)).not.toContain('appFees');
  });

  it('rejects amounts that make no sense', () => {
    expect(() => contributionQuoteRequest({ tierUsd: 2.5, forwarder: FORWARDER, refundTo: ZADDR, dry: true, now: NOW })).toThrow();
    expect(() => refundQuoteRequest({ amount: 0n, recipient: ZADDR, forwarder: FORWARDER, dry: true, now: NOW })).toThrow();
  });
});

describe('OneClickClient', () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

  it('posts quotes as JSON to the configured base URL', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => ok({ quote: { amountIn: '1' } }));
    const client = new OneClickClient({ baseUrl: 'http://mock/', fetch });
    const request = contributionQuoteRequest({ tierUsd: 5, forwarder: FORWARDER, refundTo: ZADDR, dry: true, now: NOW });
    await client.quote(request);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('http://mock/v0/quote');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual(request);
    expect((init?.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect((init?.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it('encodes the deposit address in status lookups', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => ok({ status: 'SUCCESS' }));
    await new OneClickClient({ baseUrl: 'http://mock', fetch }).status('t1 a&b');
    expect(fetch.mock.calls[0]![0]).toBe('http://mock/v0/status?depositAddress=t1%20a%26b');
  });

  it("surfaces 1Click's own error message", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(JSON.stringify({ message: 'recipient is not valid' }), { status: 400 }),
    );
    const error = await new OneClickClient({ fetch }).status('x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OneClickError);
    expect((error as OneClickError).message).toBe('recipient is not valid');
    expect((error as OneClickError).status).toBe(400);
  });

  it('explains a network failure in plain words', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(new OneClickClient({ fetch }).status('x')).rejects.toThrow(/Could not reach the swap service/);
  });

  it('handles a non-JSON error page', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('<html>502</html>', { status: 502 }));
    await expect(new OneClickClient({ fetch }).status('x')).rejects.toThrow('Swap service error (502)');
  });
});

describe('status helpers', () => {
  const all: SwapStatus[] = ['KNOWN_DEPOSIT_TX', 'PENDING_DEPOSIT', 'INCOMPLETE_DEPOSIT', 'PROCESSING', 'SUCCESS', 'REFUNDED', 'FAILED'];
  it('describes every status in both directions', () => {
    for (const s of all) {
      expect(describeSwapStatus(s, 'in').length).toBeGreaterThan(10);
      expect(describeSwapStatus(s, 'out').length).toBeGreaterThan(10);
    }
  });
  it('knows which statuses are final', () => {
    expect(all.filter(isFinalStatus)).toEqual(['SUCCESS', 'REFUNDED', 'FAILED']);
  });
});
