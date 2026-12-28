/**
 * Practice mode's pot: the same rules as contracts/src/Pot.sol, in TypeScript, so people without a wallet can try
 * the whole flow with practice money. Refunds still need a real EIP-712 signature from the slip's key, verified
 * exactly as the contract does, so practice exercises the same cryptography as the live app.
 *
 * Pure functions over plain data. src/backend/practiceEngine.test.ts runs the contract's own scenarios against it.
 */
import { type Address, type ContractErrorName, type Hex, getAddress, recoverTypedDataAddress } from 'viem';
import type { potAbi, potFactoryAbi } from '../lib/abi.generated';
import { refundTypedData } from '../lib/eip712';
import type { LedgerLine, PotStatus, PotSummary, SlipPosition } from '../lib/pot';

export interface SimPot {
  address: Address;
  payee: Address;
  goal: bigint;
  deadline: number;
  createdAt: number;
  title: string;
  details: string;
  released: boolean;
  raised: bigint;
  contributionCount: number;
  refundedTotal: bigint;
  lateOutstanding: bigint;
  balance: bigint;
  credited: Record<Address, bigint>;
  late: Record<Address, bigint>;
  nonces: Record<Address, bigint>;
  /** USDT waiting at each slip's forwarder (what 1Click has delivered but nobody has swept yet). */
  waiting: Record<Address, bigint>;
  ledger: LedgerLine[];
}

/** An error the contracts define, so practice can't invent a rule they don't have. */
export type ContractRule = ContractErrorName<typeof potAbi | typeof potFactoryAbi>;

export class PotRuleError extends Error {
  override name = 'PotRuleError';
  /** What the contract reverts with when the same rule is broken. */
  readonly rule: ContractRule;

  constructor(rule: ContractRule, message: string) {
    super(message);
    this.rule = rule;
  }
}

export function newSimPot(input: {
  address: Address;
  payee: Address;
  goal: bigint;
  deadline: number;
  createdAt: number;
  title: string;
  details: string;
}): SimPot {
  return {
    ...input,
    released: false,
    raised: 0n,
    contributionCount: 0,
    refundedTotal: 0n,
    lateOutstanding: 0n,
    balance: 0n,
    credited: {},
    late: {},
    nonces: {},
    waiting: {},
    ledger: [],
  };
}

/** Pot.initialize on a fund that already has its terms: refused for everyone, with the contract's errors in its order. */
export function initialize(pot: SimPot, caller: Address, factory: Address): never {
  if (getAddress(caller) !== getAddress(factory)) throw new PotRuleError('OnlyFactory', 'Only the factory can set a fund’s terms.');
  throw new PotRuleError('AlreadyInitialized', `The terms of ${pot.address} are already set.`);
}

export function status(pot: SimPot, now: number): PotStatus {
  if (pot.released) return 'released';
  if (pot.raised >= pot.goal) return 'goalMet';
  if (now >= pot.deadline) return 'failed';
  return 'open';
}

export function refundable(pot: SimPot, slip: Address, now: number): bigint {
  const s = getAddress(slip);
  return (pot.late[s] ?? 0n) + (status(pot, now) === 'failed' ? (pot.credited[s] ?? 0n) : 0n);
}

/** What 1Click does: a plain USDT transfer to the slip's forwarder. */
export function deliver(pot: SimPot, slip: Address, amount: bigint): SimPot {
  const s = getAddress(slip);
  return { ...pot, waiting: { ...pot.waiting, [s]: (pot.waiting[s] ?? 0n) + amount } };
}

/** Pot.sweep */
export function sweep(pot: SimPot, slip: Address, now: number): { pot: SimPot; amount: bigint; counted: boolean } {
  const s = getAddress(slip);
  const amount = pot.waiting[s] ?? 0n;
  if (amount === 0n) throw new PotRuleError('NothingToSweep', 'Nothing has arrived for this slip yet.');
  const counted = status(pot, now) === 'open';
  const next: SimPot = {
    ...pot,
    waiting: { ...pot.waiting, [s]: 0n },
    balance: pot.balance + amount,
    ledger: [...pot.ledger, { kind: counted ? 'contribution' : 'late', time: now, amount }],
  };
  if (counted) {
    next.credited = { ...pot.credited, [s]: (pot.credited[s] ?? 0n) + amount };
    next.raised = pot.raised + amount;
    next.contributionCount = pot.contributionCount + 1;
  } else {
    next.late = { ...pot.late, [s]: (pot.late[s] ?? 0n) + amount };
    next.lateOutstanding = pot.lateOutstanding + amount;
  }
  return { pot: next, amount, counted };
}

/** Pot.release */
export function release(pot: SimPot, now: number): { pot: SimPot; amount: bigint } {
  if (pot.released) throw new PotRuleError('AlreadyReleased', 'This fund has already paid out.');
  if (pot.raised < pot.goal) throw new PotRuleError('GoalNotMet', 'The goal has not been met.');
  return {
    amount: pot.raised,
    pot: {
      ...pot,
      released: true,
      balance: pot.balance - pot.raised,
      ledger: [...pot.ledger, { kind: 'release', time: now, amount: pot.raised }],
    },
  };
}

/** Pot.refund, including the slip's EIP-712 signature check against this pot as verifying contract. */
export async function refund(
  pot: SimPot,
  input: { slip: Address; to: Address; amount: bigint; expiry: number; signature: Hex; chainId: number },
  now: number,
): Promise<{ pot: SimPot; nonce: bigint }> {
  const s = getAddress(input.slip);
  if (now > input.expiry) throw new PotRuleError('SignatureExpired', 'This refund signature has expired. Sign a new one.');
  const nonce = pot.nonces[s] ?? 0n;
  const signer = await recoverTypedDataAddress({
    ...refundTypedData({ slip: s, to: getAddress(input.to), amount: input.amount, nonce, expiry: BigInt(input.expiry) }, pot.address, input.chainId),
    signature: input.signature,
  });
  if (signer !== s) throw new PotRuleError('InvalidSignature', 'This refund was not signed by the slip.');
  const owed = refundable(pot, s, now);
  if (owed === 0n || input.amount <= 0n) throw new PotRuleError('NothingToRefund', 'This slip has nothing to take back right now.');
  if (input.amount > owed) throw new PotRuleError('AmountExceedsRefundable', 'That is more than this slip is owed.');

  const lateAmount = pot.late[s] ?? 0n;
  const fromLate = input.amount < lateAmount ? input.amount : lateAmount;
  const fromCounted = input.amount - fromLate;
  const next: SimPot = {
    ...pot,
    nonces: { ...pot.nonces, [s]: nonce + 1n },
    balance: pot.balance - input.amount,
    refundedTotal: pot.refundedTotal + input.amount,
    ledger: [...pot.ledger, { kind: 'refund', time: now, amount: input.amount }],
  };
  if (fromLate !== 0n) {
    next.late = { ...pot.late, [s]: lateAmount - fromLate };
    next.lateOutstanding = pot.lateOutstanding - fromLate;
  }
  if (fromCounted !== 0n) next.credited = { ...pot.credited, [s]: (pot.credited[s] ?? 0n) - fromCounted };
  return { pot: next, nonce };
}

export function summarize(pot: SimPot, now: number): PotSummary {
  return {
    address: pot.address,
    token: '0x0000000000000000000000000000000000000000',
    payee: pot.payee,
    goal: pot.goal,
    deadline: pot.deadline,
    createdAt: pot.createdAt,
    title: pot.title,
    details: pot.details,
    status: status(pot, now),
    raised: pot.raised,
    contributionCount: pot.contributionCount,
    refundedTotal: pot.refundedTotal,
    lateOutstanding: pot.lateOutstanding,
    balance: pot.balance,
    ledgerLength: pot.ledger.length,
  };
}

export function position(pot: SimPot, slip: Address, now: number): SlipPosition {
  const s = getAddress(slip);
  return {
    credited: pot.credited[s] ?? 0n,
    late: pot.late[s] ?? 0n,
    nonce: pot.nonces[s] ?? 0n,
    refundable: refundable(pot, s, now),
  };
}

// ------------------------------------------------------------------------------------------------ persistence

/** JSON with bigints, which practice state is full of. */
export const toJson = (value: unknown): string =>
  JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? { $big: v.toString() } : v));

export const fromJson = <T>(text: string): T =>
  JSON.parse(text, (_k, v: unknown) =>
    v && typeof v === 'object' && '$big' in v && typeof (v as { $big: unknown }).$big === 'string'
      ? BigInt((v as { $big: string }).$big)
      : v,
  ) as T;
