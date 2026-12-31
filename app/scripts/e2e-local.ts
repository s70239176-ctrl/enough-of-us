/**
 * End-to-end check: `npm run e2e`. Drives the app's own backend (the code the pages call) against a fork of BNB Chain
 * mainnet, through both endings and the ways people might try to cheat. Needs Foundry and `forge build`.
 */
import assert from 'node:assert/strict';
import { type Address, type Hex, formatEther, formatUnits } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createChainBackend } from '../src/backend/chain';
import type { Backend } from '../src/backend/types';
import { attemptsFor, runAttempt } from '../src/lib/attempts';
import { REFUND_SIGNATURE_TTL_SECONDS } from '../src/lib/constants';
import { refundTypedData } from '../src/lib/eip712';
import { formatUsd } from '../src/lib/format';
import { sendRelay } from '../src/lib/relay';
import { SAMPLE_SHIELDED_ADDRESSES } from '../src/lib/sampleAddresses';
import { type Slip, decodeSlip, encodeSlip, newSlip, slipAddress } from '../src/lib/slip';
import { LOCAL_CHAIN_ID, startLocalStack, usdt } from './local-stack';

const started = Date.now();
let passed = 0;
async function step(name: string, run: () => Promise<string | void>) {
  try {
    const detail = await run();
    passed += 1;
    console.log(`  ✓ ${name}${detail ? `  (${detail})` : ''}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    throw error;
  }
}

const stack = await startLocalStack({ rpc: 18545, oneClick: 18787, relayer: 18788 });
const backend: Backend = createChainBackend({
  mode: 'local',
  chain: stack.chain,
  rpcUrls: [stack.urls.rpc],
  relayerUrl: stack.urls.relayer,
  oneClickUrl: stack.urls.oneClick,
  deployment: stack.deployment,
});
const relayerBalance = () => stack.client.getBalance({ address: stack.relayer });

/** One contributor's whole journey: slip, quote, payment, delivery, sweep. */
async function contribute(pot: Address, tierUsd: number): Promise<Slip> {
  const slip = newSlip({ chainId: LOCAL_CHAIN_ID, pot, tierUsd, now: backend.now() });
  const address = slipAddress(slip);
  const quote = await backend.quoteContribution({ pot, slip: address, tierUsd, refundTo: SAMPLE_SHIELDED_ADDRESSES.contribution });
  assert.equal(quote.recipient, backend.forwarderOf(pot, address), 'the swap must deliver to this slip’s forwarder');
  assert.equal((await backend.swapStatus(quote.depositAddress)).status, 'PENDING_DEPOSIT');
  await backend.simulatePayment!(quote.depositAddress);
  assert.equal((await backend.swapStatus(quote.depositAddress)).status, 'SUCCESS');
  assert.equal(await backend.waiting(pot, address), usdt(tierUsd));
  await backend.sweep(pot, address);
  assert.equal(await backend.waiting(pot, address), 0n);
  return slip;
}

/** What the refund form does: quote, sign with the slip, relay. */
async function refund(slip: Slip, tamperTo?: Address): Promise<{ hash: Hex | null; depositAddress: string; amount: bigint }> {
  const address = slipAddress(slip);
  const { refundable: amount, nonce } = await backend.position(slip.pot, address);
  const quote = await backend.quoteRefund({ pot: slip.pot, slip: address, amount, recipient: SAMPLE_SHIELDED_ADDRESSES.refund });
  const to = quote.depositAddress as Address;
  const expiry = BigInt((await stack.chainNow()) + REFUND_SIGNATURE_TTL_SECONDS);
  const signature = await privateKeyToAccount(slip.key).signTypedData(
    refundTypedData({ slip: address, to, amount, nonce, expiry }, slip.pot, slip.chainId),
  );
  const target = tamperTo ?? to;
  const hash = await backend.submitRefund({ pot: slip.pot, slip: address, to: target, amount, expiry, signature, depositAddress: target });
  return { hash, depositAddress: quote.depositAddress, amount };
}

/** A validly signed refund sent straight to the relayer, past every check the app makes first. */
async function signedRefund(slip: Slip, to: Address, amount: bigint, nonce: bigint) {
  const address = slipAddress(slip);
  const expiry = BigInt((await stack.chainNow()) + REFUND_SIGNATURE_TTL_SECONDS);
  const signature = await privateKeyToAccount(slip.key).signTypedData(
    refundTypedData({ slip: address, to, amount, nonce, expiry }, slip.pot, slip.chainId),
  );
  return () => sendRelay(stack.urls.relayer, { action: 'refund', pot: slip.pot, slip: address, to, amount, expiry, signature });
}

/** Puts every question behind "Try to cheat this fund" to the real contracts, and checks that asking changes nothing. */
async function tryToCheat(address: Address): Promise<string> {
  const chainTime = await stack.chainNow();
  const asked = { ...backend, now: () => chainTime };
  const before = await backend.pot(address);
  const attempts = attemptsFor(before);
  for (const attempt of attempts) {
    const outcome = await runAttempt(asked, attempt);
    const expected = attempt.expected === null
      ? { kind: 'accepted', asExpected: true }
      : { kind: 'refused', error: attempt.expected, asExpected: true };
    assert.deepEqual(outcome, expected, attempt.title);
  }
  assert.deepEqual(await backend.pot(address), before);
  return `${attempts.filter((a) => a.expected !== null).length} refused, 1 honest request accepted`;
}

try {
  console.log('\nGoal met');
  const metPot = await stack.createPot({ title: 'E2E: goal met', details: 'Local test pot.', goalUsd: 15, seconds: 86_400 });
  let metSlip!: Slip;
  await step('the pot the payee signed is exactly the pot on-chain', async () => {
    const pot = await backend.pot(metPot);
    assert.equal(pot.payee, stack.payee.address);
    assert.equal(pot.goal, usdt(15));
    assert.equal(pot.status, 'open');
  });
  await step('$5 arrives from the swap and counts', async () => {
    metSlip = await contribute(metPot, 5);
    assert.equal((await backend.pot(metPot)).raised, usdt(5));
  });
  await step('the contributor’s key never held BNB or sent a transaction', async () => {
    const address = slipAddress(metSlip);
    assert.equal(await stack.client.getBalance({ address }), 0n);
    assert.equal(await stack.client.getTransactionCount({ address }), 0);
  });
  await step('nobody can release early', () => assert.rejects(backend.release(metPot), /goal has not been met/i));
  await step('nobody can refund while the pot is open, even with a valid signature', async () => {
    await assert.rejects(await signedRefund(metSlip, stack.payee.address, usdt(5), 0n), /nothing to refund for this slip/i);
  });
  await step('“Try to cheat this fund” is refused while it is open', () => tryToCheat(metPot));
  await step('$10 more meets the goal', async () => {
    await contribute(metPot, 10);
    assert.equal((await backend.pot(metPot)).status, 'goalMet');
  });
  await step('anyone can release, and only the payee is paid', async () => {
    const before = await stack.usdtBalance(stack.payee.address);
    await backend.release(metPot);
    assert.equal((await stack.usdtBalance(stack.payee.address)) - before, usdt(15));
    const pot = await backend.pot(metPot);
    assert.equal(pot.status, 'released');
    assert.equal(pot.balance, 0n);
    return `payee received ${formatUsd(usdt(15))}`;
  });
  await step('nobody can refund after the payout', async () => {
    await assert.rejects(await signedRefund(metSlip, stack.payee.address, usdt(5), 0n), /nothing to refund for this slip/i);
  });
  await step('“Try to cheat this fund” is refused after the payout', () => tryToCheat(metPot));
  await step('it cannot be released twice', () => assert.rejects(backend.release(metPot), /already been paid out/i));

  console.log('\nGoal missed');
  const missedPot = await stack.createPot({ title: 'E2E: goal missed', details: 'Local test pot.', goalUsd: 100, seconds: 3_600 });
  const slips: Slip[] = [];
  await step('three contributors chip in $5, $10 and $25', async () => {
    for (const tier of [5, 10, 25]) slips.push(await contribute(missedPot, tier));
    assert.equal((await backend.pot(missedPot)).raised, usdt(40));
  });
  await step('the deadline passes with the goal missed', async () => {
    await stack.warp(3_601);
    assert.equal((await backend.pot(missedPot)).status, 'failed');
    await assert.rejects(backend.release(missedPot), /goal has not been met/i);
  });
  await step('“Try to cheat this fund” is refused after a missed goal', () => tryToCheat(missedPot));
  await step('a refund cannot be redirected by whoever relays it', () =>
    assert.rejects(refund(slips[0]!, stack.relayer), /signature does not match/i),
  );
  await step('each slip, restored from its saved text, gets exactly its own money back', async () => {
    for (const saved of slips.slice(0, 2).map(encodeSlip)) {
      const slip = decodeSlip(saved);
      const { depositAddress, amount } = await refund(slip);
      assert.equal(amount, usdt(slip.tierUsd));
      assert.equal(await stack.usdtBalance(depositAddress as Address), amount);
      assert.equal((await backend.swapStatus(depositAddress)).status, 'SUCCESS');
    }
  });
  await step('a refund cannot be replayed, or taken twice with a new signature', async () => {
    const pot = await stack.createPot({ title: 'E2E: replay', details: '', goalUsd: 100, seconds: 600 });
    const slip = await contribute(pot, 5);
    await contribute(pot, 5); // someone else's money, still in the pot
    await stack.warp(601);
    const to = privateKeyToAccount(generatePrivateKey()).address;
    const once = await signedRefund(slip, to, usdt(5), 0n);
    await stack.client.waitForTransactionReceipt({ hash: await once() });
    await assert.rejects(once, /signature does not match/i, 'the used nonce must void the old signature');
    await assert.rejects(await signedRefund(slip, to, usdt(5), 1n), /nothing to refund for this slip/i);
    assert.equal(await stack.usdtBalance(to), usdt(5));
    assert.equal((await backend.pot(pot)).balance, usdt(5));
  });
  await step('a refund cannot take more than the slip put in', async () => {
    const pot = await stack.createPot({ title: 'E2E: greedy', details: '', goalUsd: 100, seconds: 600 });
    const slip = await contribute(pot, 5);
    await contribute(pot, 10);
    await stack.warp(601);
    await assert.rejects(await signedRefund(slip, stack.payee.address, usdt(15), 0n), /more than the slip is owed/i);
  });
  await step('dust sent to a slip cannot block its refund', async () => {
    const pot = await stack.createPot({ title: 'E2E: dusted', details: '', goalUsd: 100, seconds: 600 });
    const slip = await contribute(pot, 5);
    await stack.warp(601);
    const to = privateKeyToAccount(generatePrivateKey()).address;
    const send = await signedRefund(slip, to, usdt(5), 0n);
    await stack.dust(pot, slipAddress(slip));
    await stack.client.waitForTransactionReceipt({ hash: await send() });
    assert.equal(await stack.usdtBalance(to), usdt(5));
    assert.equal((await backend.position(pot, slipAddress(slip))).refundable, 1n);
  });
  await step('if the swap back fails, the money returns to the slip and can be tried again', async () => {
    const slip = slips[2]!;
    const address = slipAddress(slip);
    const originalQuote = backend.quoteRefund.bind(backend);
    backend.quoteRefund = async (input) => {
      const quote = await originalQuote(input);
      await fetch(`${stack.urls.oneClick}/mock/fail`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ depositAddress: quote.depositAddress }),
      });
      return quote;
    };
    const failed = await refund(slip);
    backend.quoteRefund = originalQuote;
    assert.equal((await backend.swapStatus(failed.depositAddress)).status, 'REFUNDED');
    assert.equal(await backend.waiting(missedPot, address), usdt(25));
    await backend.sweep(missedPot, address);
    const retried = await refund(slip);
    assert.equal((await backend.swapStatus(retried.depositAddress)).status, 'SUCCESS');
  });
  await step('the pot ends empty, and its public ledger adds up', async () => {
    const pot = await backend.pot(missedPot);
    assert.equal(pot.balance, 0n);
    assert.equal(pot.lateOutstanding, 0n);
    const ledger = await backend.ledger(missedPot, pot.ledgerLength);
    const total = (kinds: string[]) => ledger.filter((l) => kinds.includes(l.kind)).reduce((sum, l) => sum + l.amount, 0n);
    assert.equal(total(['contribution', 'late']), total(['refund', 'release']));
    return `${ledger.length} lines`;
  });

  console.log('\nRelayer');
  await step('it refuses pots it did not make', () => assert.rejects(backend.release(stack.payee.address), /not one of our funds/i));
  await step('it refuses to spend gas on dust', async () => {
    const pot = await stack.createPot({ title: 'E2E: dust', details: '', goalUsd: 5, seconds: 86_400 });
    const slip = newSlip({ chainId: LOCAL_CHAIN_ID, pot, tierUsd: 5, now: backend.now() });
    await stack.deliverUsdt(backend.forwarderOf(pot, slipAddress(slip)), 1n);
    const before = await relayerBalance();
    await assert.rejects(backend.sweep(pot, slipAddress(slip)), /too small/i);
    const speck = { action: 'refund', pot, slip: slipAddress(slip), to: slipAddress(slip), amount: 1n, expiry: 2n ** 40n, signature: `0x${'11'.repeat(65)}` } as const;
    await assert.rejects(sendRelay(stack.urls.relayer, speck), /too small/i);
    assert.equal(await relayerBalance(), before);
  });
  await step('its gas use is tiny', async () => {
    // Priced at BNB Chain's usual 0.05 gwei; the fork's own gas price can differ.
    const sent = await stack.client.getTransactionCount({ address: stack.relayer });
    let gas = 0n;
    for (let n = await stack.client.getBlockNumber(), seen = 0; seen < sent && n > 0n; n -= 1n) {
      const block = await stack.client.getBlock({ blockNumber: n, includeTransactions: true });
      for (const tx of block.transactions) {
        if (tx.from.toLowerCase() !== stack.relayer.toLowerCase()) continue;
        gas += (await stack.client.getTransactionReceipt({ hash: tx.hash })).gasUsed;
        seen += 1;
      }
    }
    const perTx = gas / BigInt(sent);
    assert.ok(perTx < 250_000n, `average ${perTx} gas`);
    return `${sent} transactions, ${perTx} gas each on average, ${formatEther(gas * 50_000_000n)} BNB in total at ${formatUnits(50_000_000n, 9)} gwei`;
  });

  console.log(`\n${passed} checks passed in ${((Date.now() - started) / 1000).toFixed(0)} s\n`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  stack.close();
}
