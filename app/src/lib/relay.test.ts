import { describe, expect, it, vi } from 'vitest';
import { MIN_RELAYER_BALANCE_WEI } from './constants';
import { RelayInputError, assertRelayerReady, encodeRelayRequest, parseRelayRequest, sendRelay, type RelayRequest } from './relay';

const POT = '0xeff456dc27fa93cb0da7f120482bd42b04f6b77b';
const SLIP = '0x3333333333333333333333333333333333333333';
const TO = '0x4444444444444444444444444444444444444444';
const SIG = `0x${'ab'.repeat(65)}` as const;

describe('parseRelayRequest', () => {
  it('accepts the three actions and checksums addresses', () => {
    expect(parseRelayRequest({ action: 'release', pot: POT })).toEqual({
      action: 'release',
      pot: '0xeFf456dc27FA93cb0dA7f120482BD42B04f6B77b',
    });
    expect(parseRelayRequest({ action: 'sweep', pot: POT, slip: SLIP }).action).toBe('sweep');
    const refund = parseRelayRequest({ action: 'refund', pot: POT, slip: SLIP, to: TO, amount: '5000000000000000000', expiry: '1766001800', signature: SIG, depositAddress: TO });
    expect(refund).toMatchObject({ action: 'refund', amount: 5n * 10n ** 18n, expiry: 1_766_001_800n, depositAddress: TO });
  });

  it('round-trips through the JSON the browser sends', () => {
    const request: RelayRequest = { action: 'refund', pot: POT, slip: SLIP, to: TO, amount: 7n, expiry: 9n, signature: SIG };
    expect(parseRelayRequest(JSON.parse(encodeRelayRequest(request)))).toMatchObject({ amount: 7n, expiry: 9n });
  });

  it.each([
    [null, /JSON object/],
    [[], /JSON object/],
    [{ action: 'transfer', pot: POT }, /Unknown action/],
    [{ action: 'release', pot: 'not-an-address' }, /pot must be an address/],
    [{ action: 'release', pot: POT, to: TO }, /Unexpected field: to/],
    [{ action: 'sweep', pot: POT }, /slip must be an address/],
    [{ action: 'refund', pot: POT, slip: SLIP, to: TO, amount: '-1', expiry: '1', signature: SIG }, /amount must be a decimal/],
    [{ action: 'refund', pot: POT, slip: SLIP, to: TO, amount: 5, expiry: '1', signature: SIG }, /amount must be a decimal/],
    [{ action: 'refund', pot: POT, slip: SLIP, to: TO, amount: '1', expiry: '1', signature: '0x1234' }, /65 bytes/],
    [{ action: 'refund', pot: POT, slip: SLIP, to: TO, amount: (2n ** 256n).toString(), expiry: '1', signature: SIG }, /too large/],
    [{ action: 'refund', pot: POT, slip: SLIP, to: TO, amount: '1', expiry: '1', signature: SIG, depositAddress: 'x'.repeat(200) }, /depositAddress must be an address/],
    [{ action: 'refund', pot: POT, slip: SLIP, to: TO, amount: '1', expiry: '1', signature: SIG, depositAddress: SLIP }, /must be the refund destination/],
  ])('rejects %j', (body, message) => {
    expect(() => parseRelayRequest(body)).toThrow(RelayInputError);
    expect(() => parseRelayRequest(body)).toThrow(message);
  });
});

describe('sendRelay', () => {
  it('returns the hash on success', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(JSON.stringify({ ok: true, hash: '0xabc' })));
    await expect(sendRelay('http://relay/', { action: 'release', pot: POT }, fetch)).resolves.toBe('0xabc');
    expect(fetch.mock.calls[0]![0]).toBe('http://relay/relay');
  });

  it("passes on the relayer's reason for refusing", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(JSON.stringify({ ok: false, error: 'The goal has not been met.' }), { status: 400 }));
    await expect(sendRelay('http://relay', { action: 'release', pot: POT }, fetch)).rejects.toThrow('The goal has not been met.');
  });

  it('reassures when the relayer is unreachable', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError('offline');
    });
    await expect(sendRelay('http://relay', { action: 'release', pot: POT }, fetch)).rejects.toThrow(/money is safe/);
  });
});

describe('assertRelayerReady', () => {
  const answering = (body: string) => vi.fn<typeof globalThis.fetch>(async () => new Response(body));

  it('lets a payment start when the relayer has gas', async () => {
    const fetch = answering(JSON.stringify({ ok: true, balanceWei: MIN_RELAYER_BALANCE_WEI.toString() }));
    await expect(assertRelayerReady('http://relay/', fetch)).resolves.toBeUndefined();
    expect(fetch.mock.calls[0]![0]).toBe('http://relay/relay');
  });

  it.each([
    ['is short of gas', answering(JSON.stringify({ ok: true, balanceWei: (MIN_RELAYER_BALANCE_WEI - 1n).toString() }))],
    ['has no key', answering(JSON.stringify({ ok: false, error: 'The relayer is not configured.' }))],
    ['answers with something else', answering('<html>')],
    ['can’t be reached', vi.fn<typeof globalThis.fetch>(async () => { throw new TypeError('offline'); })],
  ])('refuses before anyone pays when the relayer %s', async (_, fetch) => {
    await expect(assertRelayerReady('http://relay', fetch)).rejects.toThrow(/haven’t been charged/);
  });
});
