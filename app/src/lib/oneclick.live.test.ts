/**
 * Live check against the real 1Click API with dry quotes (no deposit address is issued, no money moves).
 * Runs only with:  npm run test:live
 *
 * The Zcash address is a ZIP-316 test vector (orchard + sapling, no transparent part), derived from a test seed.
 */
import { describe, expect, it } from 'vitest';
import { OneClickClient, contributionQuoteRequest, refundQuoteRequest } from './oneclick';
import { checkReceiveAddress } from './zcash';
import fixture from './__fixtures__/zip316-unified-address-vectors.json';

const live = import.meta.env.MODE === 'live';
const shieldedOnly = fixture.vectors.find((v) => v.orchard_raw_addr && v.sapling_raw_addr && !v.p2pkh_bytes && v.unknown_typecode === null)!
  .unified_addr;
const FORWARDER = '0x6A31Cb5CA3e31B5C080E6e0c4efE9Ab134f39917';

describe.skipIf(!live)('1Click, live dry quotes', () => {
  const client = new OneClickClient();
  const now = Math.floor(Date.now() / 1000);

  it('uses a shielded-only address', () => {
    expect(checkReceiveAddress(shieldedOnly).level).toBe('ok');
  });

  it('quotes a $5 contribution: shielded ZEC in, exactly 5 USDT out on BNB Chain', async () => {
    const response = await client.quote(
      contributionQuoteRequest({ tierUsd: 5, forwarder: FORWARDER, refundTo: shieldedOnly, dry: true, now }),
    );
    const { quote } = response;
    console.log(
      `contribution: pay ${quote.amountInFormatted} ZEC (min ${quote.minAmountIn} zats, $${quote.amountInUsd}) ` +
        `-> ${quote.amountOutFormatted} USDT, ~${quote.timeEstimate}s`,
    );
    expect(quote.amountOut).toBe('5000000000000000000');
    expect(BigInt(quote.amountIn)).toBeGreaterThan(0n);
    expect(BigInt(quote.amountIn)).toBeGreaterThanOrEqual(BigInt(quote.minAmountIn ?? '0'));
    expect(quote.depositAddress).toBeUndefined(); // dry run
    expect(response.signature.length).toBeGreaterThan(10);
  }, 60_000);

  it('quotes a $5 refund: USDT in, shielded ZEC out', async () => {
    const response = await client.quote(
      refundQuoteRequest({ amount: 5n * 10n ** 18n, recipient: shieldedOnly, forwarder: FORWARDER, dry: true, now }),
    );
    const { quote } = response;
    console.log(`refund: 5 USDT -> ${quote.amountOutFormatted} ZEC ($${quote.amountOutUsd}), ~${quote.timeEstimate}s`);
    expect(quote.amountIn).toBe('5000000000000000000');
    expect(BigInt(quote.amountOut)).toBeGreaterThan(0n);
    expect(Number(quote.amountOutUsd)).toBeGreaterThan(4.5);
  }, 60_000);
});
