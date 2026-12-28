/**
 * Practice mode: the whole golden path with practice money, no wallet and no network. Pots follow the contract's
 * rules (practiceEngine.ts), slips are real one-time keys, and refunds need the slip's real EIP-712 signature.
 * Swaps are simulated and take seconds instead of minutes. Everything is labelled practice money on screen.
 */
import { type Address, type Hex, getAddress, keccak256, recoverTypedDataAddress, toBytes } from 'viem';
import { generatePrivateKey, privateKeyToAccount, privateKeyToAddress } from 'viem/accounts';
import { TIERS_USD, USDT_DECIMALS, ZEC_DECIMALS } from '../lib/constants';
import { createPotTypedData, forwarderOf, predictPot, type PotParams } from '../lib/eip712';
import { type SwapStatus, isFinalStatus } from '../lib/oneclick';
import { formatZec } from '../lib/zcashWallet';
import {
  type SimPot,
  deliver,
  PotRuleError,
  fromJson,
  initialize,
  newSimPot,
  position,
  refund,
  release,
  summarize,
  sweep,
  toJson,
} from './practiceEngine';
import type { Backend, Estimate, PracticeControls, SwapQuote, TrialCall } from './types';

export const PRACTICE_CHAIN_ID = 1337;
const STORAGE_KEY = 'enough-of-us.practice.v1';
const USDT = 10n ** BigInt(USDT_DECIMALS);
const ZATS = 10n ** BigInt(ZEC_DECIMALS);
/** Practice exchange rate and costs, shaped like the live quotes measured on 22 Dec 2026. */
const ZEC_USD_CENTS = 61_000n;
const SWAP_COST_BPS = 40n;
const SLIPPAGE_BPS = 100n;
const REFUND_FIXED_COST = 21n * 10n ** 16n; // about $0.21
const PRACTICE_FACTORY: Address = '0x00000000000000000000000000000000000fac70';
const PRACTICE_POT_IMPL: Address = '0x0000000000000000000000000000000000000b07';
const PRACTICE_FORWARDER_IMPL: Address = '0x0000000000000000000000000000000000000f0d';

/** The practice payee's key is public on purpose: it only ever signs practice pots. */
export const practicePayee = privateKeyToAccount(keccak256(toBytes('enough-of-us practice payee')));

interface PracticeSwap {
  depositAddress: string;
  direction: 'in' | 'out';
  pot: Address;
  slip: Address;
  amountIn: bigint;
  amountOut: bigint;
  recipient: string;
  /** Real milliseconds; swaps move on real time even when practice time is fast-forwarded. */
  paidAtMs?: number;
  /** The visitor asked for this one to go wrong. */
  fails?: boolean;
  settled: boolean;
}

interface PracticeState {
  version: 2;
  offset: number;
  pots: SimPot[];
  swaps: Record<string, PracticeSwap>;
}

const potAddress = (id: string): Address => getAddress(keccak256(toBytes(`practice pot ${id}`)).slice(0, 42));
/** The practice funds other pages link to: one still raising, and one that has met its goal and waits to be paid out. */
export const PRACTICE_OPEN_FUND = potAddress('tenants');
export const PRACTICE_MET_FUND = potAddress('traders');
const randomDeposit = (kind: 'zcash' | 'evm') => {
  const bytes = keccak256(toBytes(generatePrivateKey()));
  return kind === 'evm' ? getAddress(bytes.slice(0, 42)) : `t1Practice${bytes.slice(2, 26)}`;
};

function seed(nowSeconds: number): PracticeState {
  const tenants = newSimPot({
    address: PRACTICE_OPEN_FUND,
    payee: practicePayee.address,
    goal: 60n * USDT,
    deadline: nowSeconds + 2 * 86_400,
    createdAt: nowSeconds - 3 * 86_400,
    title: 'Tenants’ repair case: legal fund',
    details:
      'Twenty tenants want a lawyer to make the landlord fix the heating. If $60 is raised by the deadline, it pays ' +
      'the lawyer’s fee. If not, everyone gets their money back. Nobody’s name goes on a list.',
  });
  const workers = newSimPot({
    address: potAddress('workers'),
    payee: practicePayee.address,
    goal: 40n * USDT,
    deadline: nowSeconds + 5 * 86_400,
    createdAt: nowSeconds - 86_400,
    title: 'Night-shift workers: tribunal fund',
    details: 'Unpaid overtime claim. Pays a union-recommended solicitor if the goal is met; otherwise refunds everyone.',
  });
  const traders = newSimPot({
    address: PRACTICE_MET_FUND,
    payee: practicePayee.address,
    goal: 25n * USDT,
    deadline: nowSeconds + 86_400,
    createdAt: nowSeconds - 2 * 86_400,
    title: 'Street traders: licence appeal',
    details: 'Traders are appealing against losing their licences. The goal is met, so anyone can send the money on to the solicitor.',
  });
  /** Earlier contributions, one slip each, evenly spaced from the day the fund opened. */
  const contributed = (pot: SimPot, dollars: number[], every: number) =>
    dollars.reduce((p, usd, i) => {
      const slip = privateKeyToAddress(generatePrivateKey());
      return sweep(deliver(p, slip, BigInt(usd) * USDT), slip, pot.createdAt + (i + 1) * every).pot;
    }, pot);
  const t = contributed(tenants, [10, 5, 10, 10], 9000);
  const w = contributed(workers, [10], 4000);
  const met = contributed(traders, [5, 10, 10], 21_000);
  return { version: 2, offset: 0, pots: [t, w, met], swaps: {} };
}

function swapStatusAt(swap: PracticeSwap, nowMs: number): SwapStatus {
  if (swap.paidAtMs === undefined) return 'PENDING_DEPOSIT';
  const elapsed = nowMs - swap.paidAtMs;
  if (elapsed < 1500) return 'KNOWN_DEPOSIT_TX';
  if (elapsed < 5000) return 'PROCESSING';
  return swap.fails ? 'REFUNDED' : 'SUCCESS';
}

export interface PracticeBackend extends Backend {
  readonly practice: PracticeControls & {
    readonly payee: typeof practicePayee;
    createPot(params: PotParams, signature: Hex): Promise<Address>;
  };
}

export function createPracticeBackend(storage: Storage | null = globalThis.localStorage ?? null): PracticeBackend {
  const listeners = new Set<() => void>();
  let state: PracticeState = load();

  function load(): PracticeState {
    try {
      const raw = storage?.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = fromJson<PracticeState>(raw);
        if (parsed.version === 2 && Array.isArray(parsed.pots)) return parsed;
      }
    } catch {
      // fall through to a fresh practice world
    }
    return seed(Math.floor(Date.now() / 1000));
  }

  function commit(next: PracticeState) {
    state = next;
    try {
      storage?.setItem(STORAGE_KEY, toJson(state));
    } catch {
      // private browsing may block storage; practice still works for this visit
    }
    for (const listener of listeners) listener();
  }

  const now = () => Math.floor(Date.now() / 1000) + state.offset;

  function getPot(address: Address): SimPot {
    const pot = state.pots.find((p) => p.address === getAddress(address));
    if (!pot) throw new Error('There is no practice fund at that address.');
    return pot;
  }

  function putPot(pot: SimPot, extra: Partial<PracticeState> = {}) {
    commit({ ...state, ...extra, pots: state.pots.map((p) => (p.address === pot.address ? pot : p)) });
  }

  /**
   * Settles any simulated swap that has finished, exactly as 1Click would. USDT reaches the slip's forwarder from a
   * contribution that worked or a refund that didn't. In the other two cases it's ZEC that moves, which isn't tracked here.
   */
  function settle(depositAddress: string): PracticeSwap {
    const swap = state.swaps[depositAddress];
    if (!swap) throw new Error('Unknown practice payment.');
    const status = swapStatusAt(swap, Date.now());
    if (!swap.settled && isFinalStatus(status)) {
      const settled = { ...swap, settled: true };
      const swaps = { ...state.swaps, [depositAddress]: settled };
      const usdt = swap.direction === 'in' ? (status === 'SUCCESS' ? swap.amountOut : 0n) : status === 'REFUNDED' ? swap.amountIn : 0n;
      if (usdt > 0n) putPot(deliver(getPot(swap.pot), swap.slip, usdt), { swaps });
      else commit({ ...state, swaps });
      return settled;
    }
    return swap;
  }

  function contributionPrice(tierUsd: number) {
    const amountOut = BigInt(tierUsd) * USDT;
    const zats = (BigInt(tierUsd) * 100n * ZATS * (10_000n + SWAP_COST_BPS)) / ZEC_USD_CENTS / 10_000n;
    const amountIn = (zats * (10_000n + SLIPPAGE_BPS)) / 10_000n;
    return { amountIn, amountOut };
  }

  /** PotFactory.createPot's check that the payee signed exactly these terms. Returns the new fund's address. */
  async function checkedTerms(params: PotParams, signature: Hex): Promise<Address> {
    const { typedData, pot } = backend.createPotRequest(params);
    const signer = await recoverTypedDataAddress({ ...typedData, signature });
    if (signer !== getAddress(params.payee)) throw new PotRuleError('InvalidPayeeSignature', 'The payee did not sign these terms.');
    if (state.pots.some((p) => p.address === pot)) throw new PotRuleError('PotAlreadyExists', 'This fund already exists.');
    return pot;
  }

  /** Runs a call against the practice rules and throws the result away, as eth_call does on the live contracts. */
  async function simulate(call: TrialCall, from: Address): Promise<void> {
    switch (call.kind) {
      case 'release':
        release(getPot(call.pot), now());
        return;
      case 'initialize':
        return initialize(getPot(call.pot), from, PRACTICE_FACTORY);
      case 'refund':
        await refund(getPot(call.pot), { ...call, expiry: Number(call.expiry), chainId: PRACTICE_CHAIN_ID }, now());
        return;
      case 'createPot':
        await checkedTerms(call.params, call.signature);
    }
  }

  function refundPrice(amount: bigint) {
    const net = amount > REFUND_FIXED_COST ? amount - REFUND_FIXED_COST : 0n;
    return (net * 100n * ZATS) / USDT / ZEC_USD_CENTS;
  }

  const usd = (zats: bigint) => ((Number(zats) / Number(ZATS)) * Number(ZEC_USD_CENTS)) / 100;

  const backend: PracticeBackend = {
    mode: 'practice',
    chainId: PRACTICE_CHAIN_ID,
    networkLabel: 'Practice money',
    paymentMethods: ['simulated'],
    unavailableReason: null,
    now,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async featuredPots() {
      return state.pots.map((p) => ({ address: p.address, label: p.title }));
    },
    async pot(address) {
      return summarize(getPot(address), now());
    },
    async ledger(address) {
      return getPot(address).ledger;
    },
    async position(pot, slip) {
      return position(getPot(pot), slip, now());
    },
    forwarderOf: (pot, slip) => forwarderOf(pot, slip, PRACTICE_FORWARDER_IMPL),
    async waiting(pot, slip) {
      for (const swap of Object.values(state.swaps)) {
        if (swap.slip === getAddress(slip) && swap.pot === getAddress(pot)) settle(swap.depositAddress);
      }
      return getPot(pot).waiting[getAddress(slip)] ?? 0n;
    },

    async estimateContribution(tierUsd): Promise<Estimate> {
      const { amountIn } = contributionPrice(tierUsd);
      return { amountFormatted: formatZec(amountIn), usd: usd(amountIn).toFixed(2), timeEstimate: 5 };
    },
    async quoteContribution({ pot, slip, tierUsd, refundTo }): Promise<SwapQuote> {
      if (!TIERS_USD.includes(tierUsd as (typeof TIERS_USD)[number])) throw new Error('Pick $5, $10 or $25.');
      const { amountIn, amountOut } = contributionPrice(tierUsd);
      const depositAddress = randomDeposit('zcash');
      commit({
        ...state,
        swaps: {
          ...state.swaps,
          [depositAddress]: { depositAddress, direction: 'in', pot: getAddress(pot), slip: getAddress(slip), amountIn, amountOut, recipient: backend.forwarderOf(pot, slip), settled: false },
        },
      });
      return {
        depositAddress,
        amountIn,
        amountInFormatted: formatZec(amountIn),
        amountInUsd: usd(amountIn).toFixed(2),
        amountOut,
        amountOutFormatted: `${tierUsd}`,
        deadline: new Date(Date.now() + 3600_000).toISOString(),
        timeEstimate: 5,
        correlationId: `practice-${depositAddress.slice(-8)}`,
        signature: 'practice',
        refundTo,
        recipient: backend.forwarderOf(pot, slip),
      };
    },
    async swapStatus(depositAddress) {
      return { status: swapStatusAt(settle(depositAddress), Date.now()) };
    },
    async simulatePayment(depositAddress) {
      const swap = state.swaps[depositAddress];
      if (!swap) throw new Error('Unknown practice payment.');
      if (swap.paidAtMs === undefined) {
        commit({ ...state, swaps: { ...state.swaps, [depositAddress]: { ...swap, paidAtMs: Date.now() } } });
      }
    },

    async sweep(pot, slip) {
      await backend.waiting(pot, slip);
      putPot(sweep(getPot(pot), slip, now()).pot);
      return null;
    },
    async release(pot) {
      putPot(release(getPot(pot), now()).pot);
      return null;
    },

    async estimateRefund(amount): Promise<Estimate> {
      const zats = refundPrice(amount);
      return { amountFormatted: formatZec(zats), usd: usd(zats).toFixed(2), timeEstimate: 5 };
    },
    async quoteRefund({ pot, slip, amount, recipient }): Promise<SwapQuote> {
      const zats = refundPrice(amount);
      const depositAddress = randomDeposit('evm');
      commit({
        ...state,
        swaps: {
          ...state.swaps,
          [depositAddress]: { depositAddress, direction: 'out', pot: getAddress(pot), slip: getAddress(slip), amountIn: amount, amountOut: zats, recipient, settled: false },
        },
      });
      return {
        depositAddress,
        amountIn: amount,
        amountInFormatted: (Number(amount) / Number(USDT)).toFixed(2),
        amountOut: zats,
        amountOutFormatted: formatZec(zats),
        amountOutUsd: usd(zats).toFixed(2),
        deadline: new Date(Date.now() + 3600_000).toISOString(),
        timeEstimate: 5,
        correlationId: `practice-${depositAddress.slice(-8)}`,
        signature: 'practice',
        refundTo: backend.forwarderOf(pot, slip),
        recipient,
      };
    },
    async submitRefund({ pot, slip, to, amount, expiry, signature, depositAddress }) {
      const result = await refund(getPot(pot), { slip, to, amount, expiry: Number(expiry), signature, chainId: PRACTICE_CHAIN_ID }, now());
      const swap = state.swaps[depositAddress];
      const swaps = swap ? { ...state.swaps, [depositAddress]: { ...swap, paidAtMs: Date.now() } } : state.swaps;
      putPot(result.pot, { swaps });
      return null;
    },

    async tryCall(call, from) {
      try {
        await simulate(call, from);
        return { accepted: true };
      } catch (error) {
        if (error instanceof PotRuleError) return { accepted: false, error: error.rule };
        throw error;
      }
    },

    createPotRequest(params) {
      return {
        typedData: createPotTypedData(params, PRACTICE_FACTORY, PRACTICE_CHAIN_ID),
        pot: predictPot(params, PRACTICE_FACTORY, PRACTICE_POT_IMPL),
      };
    },

    txUrl: () => null,
    addressUrl: () => null,

    practice: {
      payee: practicePayee,
      offset: () => state.offset,
      fastForwardTo(pot) {
        const target = getPot(pot).deadline + 1;
        const realNow = Math.floor(Date.now() / 1000);
        commit({ ...state, offset: Math.max(state.offset, target - realNow) });
      },
      async fillGoal(pot) {
        let p = getPot(pot);
        const t = now();
        while (p.raised < p.goal && p.deadline > t) {
          const slip = privateKeyToAddress(generatePrivateKey());
          p = sweep(deliver(p, slip, 10n * USDT), slip, t).pot;
        }
        putPot(p);
      },
      failSwap(depositAddress) {
        const swap = state.swaps[depositAddress];
        if (!swap) throw new Error('Unknown practice payment.');
        if (swap.paidAtMs !== undefined) throw new Error('That practice swap has already started.');
        commit({ ...state, swaps: { ...state.swaps, [depositAddress]: { ...swap, fails: true } } });
      },
      reset() {
        commit(seed(Math.floor(Date.now() / 1000)));
      },
      async createPot(params, signature) {
        const pot = await checkedTerms(params, signature);
        const created = newSimPot({
          address: pot,
          payee: getAddress(params.payee),
          goal: params.goal,
          deadline: Number(params.deadline),
          createdAt: now(),
          title: params.title,
          details: params.details,
        });
        commit({ ...state, pots: [created, ...state.pots] });
        return pot;
      },
    },
  };
  return backend;
}
