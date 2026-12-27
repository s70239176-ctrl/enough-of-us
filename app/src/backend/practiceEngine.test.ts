/**
 * The contract's own scenarios (contracts/test/Pot.t.sol), run against practice mode's TypeScript rules, so
 * practice money behaves exactly like the real pot.
 */
import { describe, expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { refundTypedData } from '../lib/eip712';
import {
  PotRuleError,
  type SimPot,
  deliver,
  fromJson,
  newSimPot,
  refund,
  refundable,
  release,
  status,
  summarize,
  sweep,
  toJson,
} from './practiceEngine';

const USDT = 10n ** 18n;
const CHAIN = 1337;
const T0 = 1_766_000_000;
const DEST: Address = '0x4444444444444444444444444444444444444444';
const key = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;
const alice = privateKeyToAccount(key(0xa11ce));
const bob = privateKeyToAccount(key(0xb0b));

const makePot = (goal = 25n * USDT): SimPot =>
  newSimPot({
    address: '0x00000000000000000000000000000000000000aa',
    payee: '0x00000000000000000000000000000000000000bb',
    goal,
    deadline: T0 + 86_400,
    createdAt: T0,
    title: 'Practice pot',
    details: '',
  });

function contribute(pot: SimPot, slip: Address, amount: bigint, now = T0) {
  return sweep(deliver(pot, slip, amount), slip, now);
}

async function signRefund(pot: SimPot, account: typeof alice, to: Address, amount: bigint, expiry: number) {
  const nonce = pot.nonces[account.address] ?? 0n;
  return account.signTypedData(refundTypedData({ slip: account.address, to, amount, nonce, expiry: BigInt(expiry) }, pot.address, CHAIN));
}

async function doRefund(pot: SimPot, account: typeof alice, now: number, to = DEST) {
  const amount = refundable(pot, account.address, now);
  const expiry = now + 1800;
  const signature = await signRefund(pot, account, to, amount, expiry);
  return refund(pot, { slip: account.address, to, amount, expiry, signature, chainId: CHAIN }, now);
}

describe('practice pot follows Pot.sol', () => {
  it('goal met: release pays exactly what was raised, once', () => {
    let pot = contribute(makePot(), alice.address, 10n * USDT).pot;
    pot = contribute(pot, bob.address, 15n * USDT).pot;
    expect(status(pot, T0)).toBe('goalMet');
    const released = release(pot, T0);
    expect(released.amount).toBe(25n * USDT);
    expect(released.pot.balance).toBe(0n);
    expect(status(released.pot, T0)).toBe('released');
    expect(() => release(released.pot, T0)).toThrow(PotRuleError);
  });

  it('goal missed: everyone gets back exactly what they put in', async () => {
    let pot = contribute(makePot(), alice.address, 10n * USDT).pot;
    pot = contribute(pot, bob.address, 5n * USDT).pot;
    const after = T0 + 86_400;
    expect(status(pot, after)).toBe('failed');
    expect(() => release(pot, after)).toThrow(/goal has not been met/);
    pot = (await doRefund(pot, alice, after)).pot;
    pot = (await doRefund(pot, bob, after)).pot;
    expect(pot.balance).toBe(0n);
    expect(pot.refundedTotal).toBe(15n * USDT);
    expect(pot.raised).toBe(15n * USDT);
    expect(pot.ledger.map((l) => l.kind)).toEqual(['contribution', 'contribution', 'refund', 'refund']);
  });

  it('money after the deadline or the goal is late, never released, always refundable', async () => {
    let pot = contribute(makePot(), alice.address, 25n * USDT).pot;
    const late = contribute(pot, bob.address, 5n * USDT);
    expect(late.counted).toBe(false);
    pot = release(late.pot, T0).pot;
    expect(pot.balance).toBe(5n * USDT);
    expect(refundable(pot, bob.address, T0)).toBe(5n * USDT);
    expect(refundable(pot, alice.address, T0)).toBe(0n);
    pot = (await doRefund(pot, bob, T0)).pot;
    expect(pot.balance).toBe(0n);
  });

  it('nothing to refund while open; nothing to sweep twice', async () => {
    const pot = contribute(makePot(), alice.address, 5n * USDT).pot;
    expect(() => sweep(pot, alice.address, T0)).toThrow(/Nothing has arrived/);
    await expect(doRefund(pot, alice, T0)).rejects.toThrow(/nothing to take back/);
  });

  it('rejects a wrong signer, a redirected destination, more than is owed, an expired or replayed signature', async () => {
    const pot = contribute(makePot(), alice.address, 10n * USDT).pot;
    const now = T0 + 86_400;
    const expiry = now + 1800;
    const good = await signRefund(pot, alice, DEST, 10n * USDT, expiry);
    const base = { slip: alice.address, to: DEST, amount: 10n * USDT, expiry, signature: good, chainId: CHAIN };

    const byBob = await signRefund(pot, bob, DEST, 10n * USDT, expiry);
    await expect(refund(pot, { ...base, signature: byBob }, now)).rejects.toThrow(/not signed by the slip/);
    await expect(refund(pot, { ...base, to: bob.address }, now)).rejects.toThrow(/not signed by the slip/);
    const greedy = await signRefund(pot, alice, DEST, 10n * USDT + 1n, expiry);
    await expect(refund(pot, { ...base, amount: 10n * USDT + 1n, signature: greedy }, now)).rejects.toThrow(/more than/);
    await expect(refund(pot, base, expiry + 1)).rejects.toThrow(/expired/);

    const once = await refund(pot, base, now);
    const refilled = contribute(once.pot, alice.address, 10n * USDT, now).pot; // swap back failed, USDT returned
    await expect(refund(refilled, base, now)).rejects.toThrow(/not signed by the slip/); // nonce moved on
  });

  it('dust sent to a slip after its owner signs cannot block the refund', async () => {
    const pot = contribute(makePot(), alice.address, 10n * USDT).pot;
    const now = T0 + 86_400;
    const signature = await signRefund(pot, alice, DEST, 10n * USDT, now + 1800);
    const dusted = contribute(pot, alice.address, 1n, now).pot;
    const after = await refund(dusted, { slip: alice.address, to: DEST, amount: 10n * USDT, expiry: now + 1800, signature, chainId: CHAIN }, now);
    expect(after.pot.balance).toBe(1n);
    expect(refundable(after.pot, alice.address, now)).toBe(1n);
    expect(after.pot.credited[alice.address]).toBe(1n);
    expect(after.pot.lateOutstanding).toBe(0n);
  });

  it('a signature for one pot is useless on another', async () => {
    const potA = contribute(makePot(), alice.address, 10n * USDT).pot;
    const potB = { ...potA, address: '0x00000000000000000000000000000000000000cc' as Address };
    const now = T0 + 86_400;
    const signature = await signRefund(potA, alice, DEST, 10n * USDT, now + 60);
    await expect(
      refund(potB, { slip: alice.address, to: DEST, amount: 10n * USDT, expiry: now + 60, signature, chainId: CHAIN }, now),
    ).rejects.toThrow(/not signed by the slip/);
  });

  it('conserves money across random histories (like the Solidity fuzz test)', async () => {
    let seed = 12345;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let run = 0; run < 40; run++) {
      const accounts = Array.from({ length: 1 + Math.floor(random() * 6) }, (_, i) => privateKeyToAccount(key(1000 + run * 10 + i)));
      let pot = makePot(BigInt(1 + Math.floor(random() * 60)) * USDT);
      let now = T0;
      let delivered = 0n;
      for (const account of accounts) {
        const amount = BigInt(1 + Math.floor(random() * 30)) * USDT;
        if (random() < 0.3) now += 50_000;
        pot = contribute(pot, account.address, amount, now).pot;
        delivered += amount;
      }
      now = T0 + 200_000;
      let paid = 0n;
      if (status(pot, now) === 'goalMet') {
        const r = release(pot, now);
        pot = r.pot;
        paid = r.amount;
      }
      for (const account of accounts) {
        if (refundable(pot, account.address, now) > 0n) pot = (await doRefund(pot, account, now)).pot;
      }
      expect(paid + pot.refundedTotal).toBe(delivered);
      expect(pot.balance).toBe(0n);
      expect(summarize(pot, now).ledgerLength).toBe(pot.ledger.length);
    }
  });

  it('survives a save and load', () => {
    const pot = contribute(makePot(), alice.address, 10n * USDT).pot;
    expect(fromJson<SimPot>(toJson(pot))).toEqual(pot);
  });
});
