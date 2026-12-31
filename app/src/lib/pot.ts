/**
 * Reading pots from BNB Chain. Everything a page shows comes from `summary()` and `ledger()`: plain eth_calls, no
 * indexer and no log scanning, so any public RPC works and anyone can check the same numbers on BscScan.
 */
import { type Address, type PublicClient, getAddress } from 'viem';
import { potAbi } from './abi.generated';
import { CONTRIBUTION_CUTOFF_SECONDS, DUST } from './constants';
import { plainText } from './format';

export const POT_STATUSES = ['open', 'goalMet', 'released', 'failed'] as const;
export type PotStatus = (typeof POT_STATUSES)[number];

export const LEDGER_KINDS = ['contribution', 'late', 'refund', 'release'] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

export interface LedgerLine {
  kind: LedgerKind;
  /** Unix seconds. */
  time: number;
  amount: bigint;
}

export interface PotSummary {
  address: Address;
  token: Address;
  payee: Address;
  goal: bigint;
  deadline: number;
  createdAt: number;
  title: string;
  details: string;
  status: PotStatus;
  raised: bigint;
  contributionCount: number;
  refundedTotal: bigint;
  lateOutstanding: bigint;
  balance: bigint;
  ledgerLength: number;
}

/**
 * A payment too small to list. Anyone can send a fund specks of USDT, each adding a line to its public ledger for less
 * than a cent, so the site counts and shows only real amounts.
 */
export const isSpeck = (line: Pick<LedgerLine, 'kind' | 'amount'>) => line.kind !== 'release' && line.amount < DUST;

/** A missed fund that has given back everything it held. */
export const allRefunded = (p: Pick<PotSummary, 'status' | 'refundedTotal' | 'balance'>) =>
  p.status === 'failed' && p.refundedTotal > 0n && p.balance === 0n;

export interface SlipPosition {
  credited: bigint;
  late: bigint;
  nonce: bigint;
  refundable: bigint;
}

export async function readPot(client: PublicClient, address: Address): Promise<PotSummary> {
  const s = await client.readContract({ address, abi: potAbi, functionName: 'summary' });
  return {
    address: getAddress(address),
    token: s.token,
    payee: s.payee,
    goal: s.goal,
    deadline: Number(s.deadline),
    createdAt: Number(s.createdAt),
    title: plainText(s.title) || 'Untitled fund',
    details: plainText(s.details),
    status: POT_STATUSES[s.status] ?? 'open',
    raised: s.raised,
    contributionCount: Number(s.contributionCount),
    refundedTotal: s.refundedTotal,
    lateOutstanding: s.lateOutstanding,
    balance: s.balance,
    ledgerLength: Number(s.ledgerLength),
  };
}

export async function readLedger(client: PublicClient, address: Address, length: number): Promise<LedgerLine[]> {
  const pageSize = 200;
  const lines: LedgerLine[] = [];
  for (let offset = 0; offset < length; offset += pageSize) {
    const page = await client.readContract({
      address,
      abi: potAbi,
      functionName: 'ledger',
      args: [BigInt(offset), BigInt(pageSize)],
    });
    for (const e of page) lines.push({ kind: LEDGER_KINDS[e.kind] ?? 'contribution', time: Number(e.time), amount: e.amount });
  }
  return lines;
}

export async function readSlipPosition(client: PublicClient, pot: Address, slip: Address): Promise<SlipPosition> {
  const contract = { address: pot, abi: potAbi, args: [slip] } as const;
  const [credited, late, nonce, refundable] = await Promise.all([
    client.readContract({ ...contract, functionName: 'credited' }),
    client.readContract({ ...contract, functionName: 'late' }),
    client.readContract({ ...contract, functionName: 'nonces' }),
    client.readContract({ ...contract, functionName: 'refundable' }),
  ]);
  return { credited, late, nonce, refundable };
}

/** Whether a new contribution can still count. Swaps take minutes, so the window closes before the deadline. */
export function contributionWindow(pot: Pick<PotSummary, 'status' | 'deadline'>, now: number): { open: boolean; reason: string } {
  if (pot.status === 'released') return { open: false, reason: 'This fund reached its goal and has paid out.' };
  if (pot.status === 'goalMet') return { open: false, reason: 'This fund has reached its goal.' };
  if (pot.status === 'failed') return { open: false, reason: 'This fund missed its goal. Contributors can take their money back.' };
  if (pot.deadline - now < CONTRIBUTION_CUTOFF_SECONDS) {
    return { open: false, reason: 'Too close to the deadline: a payment might not arrive in time to count.' };
  }
  return { open: true, reason: '' };
}

/** Share of the goal raised, from 0 to 1. */
export function progress(pot: Pick<PotSummary, 'raised' | 'goal'>): number {
  if (pot.goal === 0n) return 0;
  const basisPoints = (pot.raised * 10_000n) / pot.goal;
  return Math.min(1, Number(basisPoints) / 10_000);
}
