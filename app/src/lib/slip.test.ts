import { describe, expect, it } from 'vitest';
import { privateKeyToAddress } from 'viem/accounts';
import { MemoryStorage, SlipError, SlipStore, decodeSlip, encodeSlip, newSlip, slipAddress, slipFile } from './slip';

const POT = '0xeFf456dc27FA93cb0dA7f120482BD42B04f6B77b';
const make = () => newSlip({ chainId: 56, pot: POT, tierUsd: 5, now: 1_766_000_000.7 });

describe('return slips', () => {
  it('makes a fresh key every time', () => {
    const a = make();
    const b = make();
    expect(a.key).not.toBe(b.key);
    expect(a.createdAt).toBe(1_766_000_000);
    expect(slipAddress(a)).toBe(privateKeyToAddress(a.key));
  });

  it('round-trips through text', () => {
    const slip = make();
    const text = encodeSlip(slip);
    expect(text).toMatch(/^EOU1\.[A-Za-z0-9_-]+\.[0-9a-f]{8}$/);
    expect(decodeSlip(text)).toEqual(slip);
  });

  it('survives the whitespace and line breaks that copying adds', () => {
    const slip = make();
    const text = encodeSlip(slip);
    const wrapped = `  ${text.slice(0, 30)}\n${text.slice(30, 60)}\r\n ${text.slice(60)}  `;
    expect(decodeSlip(wrapped)).toEqual(slip);
  });

  it('catches every single-character typo, so a damaged slip never becomes a different key', () => {
    const text = encodeSlip(make());
    const alphabet = 'ABCabc012-_';
    for (let i = 5; i < text.length; i++) {
      if (text[i] === '.') continue;
      const replacement = alphabet.split('').find((c) => c !== text[i])!;
      const typo = text.slice(0, i) + replacement + text.slice(i + 1);
      expect(() => decodeSlip(typo), `position ${i}`).toThrow(SlipError);
    }
  });

  it('rejects truncated and foreign text with a readable message', () => {
    const text = encodeSlip(make());
    expect(() => decodeSlip(text.slice(0, -3))).toThrow(/incomplete or has a typo/);
    expect(() => decodeSlip('hello')).toThrow(/starts with EOU1/);
    expect(() => decodeSlip('EOU1.!!!.00000000')).toThrow(SlipError);
  });

  it('makes a plain-text file that says what the slip is for', () => {
    const slip = make();
    const file = slipFile(slip, 'Tenants legal fund (demo)');
    expect(file.name).toMatch(/^return-slip-2025-12-17-[0-9a-f]{6}\.txt$/);
    expect(file.text).toContain('Tenants legal fund (demo)');
    expect(file.text).toContain(encodeSlip(slip));
    expect(decodeSlip(file.text.split('\n').find((l) => l.startsWith('EOU1.'))!)).toEqual(slip);
  });
});

describe('SlipStore', () => {
  it('saves, finds, updates and forgets slips by address', () => {
    const store = new SlipStore(new MemoryStorage());
    const a = make();
    const b = make();
    store.save({ slip: a, backedUp: false });
    store.save({ slip: b, backedUp: true });
    expect(store.list()).toHaveLength(2);
    expect(store.get(slipAddress(a))?.backedUp).toBe(false);
    expect(store.forPot(POT, 56)).toHaveLength(2);
    expect(store.forPot(POT, 97)).toHaveLength(0);

    store.update(slipAddress(a), (r) => ({ ...r, backedUp: true }));
    expect(store.get(slipAddress(a))?.backedUp).toBe(true);
    expect(store.list()).toHaveLength(2);

    store.forget(slipAddress(a));
    expect(store.get(slipAddress(a))).toBeUndefined();
    store.forget(slipAddress(b));
    expect(store.list()).toEqual([]);
  });

  it('keeps the quote of a swap that a later try replaced', () => {
    const store = new SlipStore(new MemoryStorage());
    const slip = make();
    const address = slipAddress(slip);
    const quote = (depositAddress: string) => ({
      depositAddress, amountIn: '1', amountInFormatted: '1', amountOut: '1', amountOutFormatted: '1', deadline: '', timeEstimate: 5,
      correlationId: `id-${depositAddress}`, signature: 's', refundTo: 'r', recipient: 'p',
    });
    store.save({ slip, backedUp: true });
    store.startSwap(address, 'forward', quote('first'));
    expect(store.get(address)?.earlier).toBeUndefined();
    store.startSwap(address, 'forward', quote('second'));
    store.startSwap(address, 'refund', { ...quote('third'), expiry: 1 });
    const record = store.get(address)!;
    expect(record).toMatchObject({ backedUp: true, forward: { depositAddress: 'second' }, refund: { depositAddress: 'third' } });
    expect(record.earlier?.map((q) => q.correlationId)).toEqual(['id-first']);
  });

  it('ignores corrupt storage instead of crashing the page', () => {
    const storage = new MemoryStorage();
    storage.setItem('enough-of-us.slips.v1', '{not json');
    expect(new SlipStore(storage).list()).toEqual([]);
  });

  it('refuses to update a slip it does not hold', () => {
    expect(() => new SlipStore(new MemoryStorage()).update(slipAddress(make()), (r) => r)).toThrow(SlipError);
  });
});
