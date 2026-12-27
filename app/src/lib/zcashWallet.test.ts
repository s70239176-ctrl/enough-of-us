import { describe, expect, it, vi } from 'vitest';
import type { NoirZcashProvider } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import { createNoirWallet, formatZec, latestRecentArrival, paymentRequestUri, toSeconds } from './zcashWallet';

/** Stands in for the NoirWallet extension underneath Rhea's real adapter, recording every request. */
function fakeExtension(overrides: Record<string, unknown> = {}) {
  const calls: { method: string; params?: readonly unknown[] }[] = [];
  const responses: Record<string, unknown> = {
    zcash_requestAccounts: {
      transparent: 't1Transparent',
      shielded: 'u1main',
      accounts: [
        { id: 'a', label: 'Main', walletId: 'w', accountId: '0', addresses: { transparent: 't1a', shielded: 'u1main' } },
        { id: 'b', label: 'Refunds', walletId: 'w', accountId: '1', addresses: { transparent: 't1b', shielded: 'u1fresh' } },
      ],
    },
    zcash_sendTransaction: 'zcash-txid-123',
    zcash_getTransactionHistory: [],
    ...overrides,
  };
  const provider: NoirZcashProvider = {
    request: vi.fn(async ({ method, params }) => {
      calls.push({ method, params });
      const value = responses[method];
      if (value instanceof Error) throw value;
      return value as never;
    }),
    on: vi.fn(),
    removeListener: vi.fn(),
  };
  return { provider, calls };
}

describe('formatZec and payment requests', () => {
  it('formats zatoshis the way the wallet validates them', () => {
    expect(formatZec(836394n)).toBe('0.00836394');
    expect(formatZec(100_000_000n)).toBe('1');
    expect(formatZec(150_000_000n)).toBe('1.5');
    expect(formatZec(1n)).toBe('0.00000001');
    expect(formatZec(0n)).toBe('0');
    expect(() => formatZec(-1n)).toThrow(RangeError);
    // Rhea's adapter accepts exactly this shape: /^(?:0|[1-9]\d*)(?:\.\d{1,8})?$/
    for (const z of [1n, 836394n, 100_000_000n, 123_456_789_012n]) expect(formatZec(z)).toMatch(/^(?:0|[1-9]\d*)(?:\.\d{1,8})?$/);
  });

  it('builds a ZIP-321 URI any wallet can scan', () => {
    expect(paymentRequestUri('t1deposit', 836394n)).toBe('zcash:t1deposit?amount=0.00836394');
  });
});

describe('recent-arrival warning', () => {
  const now = 1_766_000_000;
  it('finds the latest incoming payment within 24 hours, in seconds or milliseconds', () => {
    const history = [
      { txid: 'a', type: 'received', amount: '1', status: 'confirmed', timestamp: (now - 3600) * 1000 },
      { txid: 'b', type: 'sent', amount: '1', status: 'confirmed', timestamp: now - 60 },
      { txid: 'c', type: 'receive', amount: '1', status: 'confirmed', timestamp: now - 7200 },
      { txid: 'd', type: 'received', amount: '1', status: 'confirmed', timestamp: now - 90_000 },
    ];
    expect(latestRecentArrival(history, now)).toBe(now - 3600);
    expect(latestRecentArrival(history.slice(1), now)).toBe(now - 7200);
    expect(latestRecentArrival([history[3]!], now)).toBeNull();
    expect(toSeconds(1_766_000_000_000)).toBe(1_766_000_000);
  });
});

describe('NoirWallet through the official adapter', () => {
  it('lists every account so the contributor can pick a fresh shielded address', async () => {
    const { provider } = fakeExtension();
    const accounts = await createNoirWallet({ provider }).connect();
    expect(accounts).toEqual([
      { label: 'Main', shieldedAddress: 'u1main' },
      { label: 'Refunds', shieldedAddress: 'u1fresh' },
    ]);
  });

  it('always pays from the shielded pool, with the exact quoted amount', async () => {
    const { provider, calls } = fakeExtension();
    const wallet = createNoirWallet({ provider });
    await wallet.connect();
    const txid = await wallet.pay('t1OneClickDeposit', 836394n);
    expect(txid).toBe('zcash-txid-123');
    const send = calls.find((c) => c.method === 'zcash_sendTransaction')!;
    expect(send.params).toEqual([{ to: 't1OneClickDeposit', amount: '0.00836394', fundingSource: 'shielded' }]);
  });

  it('never blocks a payment because history is unavailable', async () => {
    const { provider } = fakeExtension({ zcash_getTransactionHistory: new Error('not supported') });
    const wallet = createNoirWallet({ provider });
    await wallet.connect();
    await expect(wallet.recentArrival(1_766_000_000)).resolves.toBeNull();
  });

  it('passes the wallet’s rejection through to the page', async () => {
    const rejection = Object.assign(new Error('User rejected the request'), { code: 4001 });
    const { provider } = fakeExtension({ zcash_sendTransaction: rejection });
    const wallet = createNoirWallet({ provider });
    await wallet.connect();
    await expect(wallet.pay('t1x', 1000n)).rejects.toThrow(/rejected/i);
  });
});
