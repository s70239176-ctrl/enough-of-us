import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';
import { refundTypedData } from '../lib/eip712';
import { MemoryStorage, newSlip, slipAddress } from '../lib/slip';
import { PRACTICE_CHAIN_ID, PRACTICE_MET_FUND, PRACTICE_OPEN_FUND, createPracticeBackend } from './practice';

const USDT = 10n ** 18n;
const ZADDR = 'u1practice-fresh-address';

describe('practice backend: both golden paths, as the pages drive them', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  async function contribute(backend: ReturnType<typeof createPracticeBackend>, pot: `0x${string}`, tierUsd: number) {
    const slip = newSlip({ chainId: PRACTICE_CHAIN_ID, pot, tierUsd, now: backend.now() });
    const address = slipAddress(slip);
    const quote = await backend.quoteContribution({ pot, slip: address, tierUsd, refundTo: ZADDR });
    expect(quote.amountOut).toBe(BigInt(tierUsd) * USDT);
    expect(quote.recipient).toBe(backend.forwarderOf(pot, address));
    expect((await backend.swapStatus(quote.depositAddress)).status).toBe('PENDING_DEPOSIT');
    await backend.simulatePayment!(quote.depositAddress);
    expect((await backend.swapStatus(quote.depositAddress)).status).toBe('KNOWN_DEPOSIT_TX');
    vi.advanceTimersByTime(6000);
    expect((await backend.swapStatus(quote.depositAddress)).status).toBe('SUCCESS');
    expect(await backend.waiting(pot, address)).toBe(BigInt(tierUsd) * USDT);
    await backend.sweep(pot, address);
    return slip;
  }

  it('starts with two practice pots still raising and one ready to pay out', async () => {
    const backend = createPracticeBackend(new MemoryStorage() as unknown as Storage);
    const pots = await backend.featuredPots();
    expect(pots.map((p) => p.address)).toEqual([PRACTICE_OPEN_FUND, expect.any(String), PRACTICE_MET_FUND]);
    const tenants = await backend.pot(pots[0]!.address);
    expect(tenants.raised).toBe(35n * USDT);
    expect(tenants.status).toBe('open');
    expect((await backend.ledger(tenants.address, 99)).every((l) => l.kind === 'contribution')).toBe(true);
    expect((await backend.pot(PRACTICE_MET_FUND)).status).toBe('goalMet');
    await backend.release(PRACTICE_MET_FUND);
    expect(await backend.pot(PRACTICE_MET_FUND)).toMatchObject({ status: 'released', balance: 0n });
  });

  it('missed goal: contribute, fast-forward past the deadline, refund with the slip’s signature', async () => {
    const backend = createPracticeBackend(new MemoryStorage() as unknown as Storage);
    const pot = (await backend.featuredPots())[0]!.address;
    const slip = await contribute(backend, pot, 5);
    const address = slipAddress(slip);
    expect((await backend.pot(pot)).raised).toBe(40n * USDT);
    expect((await backend.position(pot, address)).credited).toBe(5n * USDT);

    backend.practice.fastForwardTo(pot);
    expect((await backend.pot(pot)).status).toBe('failed');
    const owed = (await backend.position(pot, address)).refundable;
    expect(owed).toBe(5n * USDT);

    const estimate = await backend.estimateRefund(owed);
    expect(Number(estimate.usd)).toBeGreaterThan(4.7);
    const quote = await backend.quoteRefund({ pot, slip: address, amount: owed, recipient: ZADDR });
    const expiry = BigInt(backend.now() + 1800);
    const signature = await privateKeyToAccount(slip.key).signTypedData(
      refundTypedData({ slip: address, to: quote.depositAddress as `0x${string}`, amount: owed, nonce: 0n, expiry }, pot, PRACTICE_CHAIN_ID),
    );
    await backend.submitRefund({ pot, slip: address, to: quote.depositAddress as `0x${string}`, amount: owed, expiry, signature, depositAddress: quote.depositAddress });
    expect((await backend.position(pot, address)).refundable).toBe(0n);
    vi.advanceTimersByTime(6000);
    expect((await backend.swapStatus(quote.depositAddress)).status).toBe('SUCCESS');
    expect((await backend.pot(pot)).refundedTotal).toBe(5n * USDT);
  });

  it('met goal: others fill the rest, anyone releases to the signed payee', async () => {
    const backend = createPracticeBackend(new MemoryStorage() as unknown as Storage);
    const pot = (await backend.featuredPots())[0]!.address;
    await contribute(backend, pot, 10);
    await backend.practice.fillGoal(pot);
    expect((await backend.pot(pot)).status).toBe('goalMet');
    await backend.release(pot);
    const after = await backend.pot(pot);
    expect(after.status).toBe('released');
    expect(after.balance).toBe(0n);
    expect((await backend.ledger(pot, 99)).at(-1)?.kind).toBe('release');
  });

  it('creates a pot only from the payee’s own signature', async () => {
    const backend = createPracticeBackend(new MemoryStorage() as unknown as Storage);
    const params = {
      payee: backend.practice.payee.address,
      goal: 30n * USDT,
      deadline: BigInt(backend.now() + 86_400),
      salt: `0x${'01'.padStart(64, '0')}` as const,
      title: 'My practice pot',
      details: '',
    };
    const { typedData, pot } = backend.createPotRequest(params);
    const stranger = privateKeyToAccount(`0x${'42'.repeat(32)}`);
    await expect(backend.practice.createPot(params, await stranger.signTypedData(typedData))).rejects.toThrow(/did not sign/);
    const created = await backend.practice.createPot(params, await backend.practice.payee.signTypedData(typedData));
    expect(created).toBe(pot);
    expect((await backend.pot(pot)).title).toBe('My practice pot');
  });

  it('keeps its state across reloads and resets cleanly', async () => {
    const storage = new MemoryStorage() as unknown as Storage;
    const first = createPracticeBackend(storage);
    const pot = (await first.featuredPots())[0]!.address;
    await contribute(first, pot, 25);
    const second = createPracticeBackend(storage);
    expect((await second.pot(pot)).raised).toBe(60n * USDT);
    second.practice.reset();
    expect((await second.pot((await second.featuredPots())[0]!.address)).raised).toBe(35n * USDT);
  });
});
