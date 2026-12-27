/** Turns a fund's ledger into the numbers and positions its chart needs. */
import { USDT_DECIMALS } from './constants';
import type { LedgerLine } from './pot';

export interface ChartPoint {
  time: number;
  amount: bigint;
  /** Raised so far, this contribution included. */
  total: bigint;
}

/** Only contributions count toward the goal: late payments never do, and refunds don't lower what was raised. */
export function raisedOverTime(lines: LedgerLine[]): ChartPoint[] {
  let total = 0n;
  return lines
    .filter((l) => l.kind === 'contribution')
    .map((l) => {
      total += l.amount;
      return { time: l.time, amount: l.amount, total };
    });
}

/** The fund's balance after each ledger line, in order. */
export function balances(lines: LedgerLine[]): bigint[] {
  let held = 0n;
  return lines.map((l) => (held += l.kind === 'refund' || l.kind === 'release' ? -l.amount : l.amount));
}

const DOLLAR = 10n ** BigInt(USDT_DECIMALS);
const STEPS = [1n, 2n, 5n, 10n, 20n, 25n, 50n, 100n];
const DAY = 86_400;

export function chartScale(input: {
  start: number;
  end: number;
  top: bigint;
  width: number;
  height: number;
  margin: { top: number; right: number; bottom: number; left: number };
}) {
  const { start, end, top, width, height, margin } = input;
  const innerWidth = Math.max(1, width - margin.left - margin.right);
  const innerHeight = height - margin.top - margin.bottom;
  const dollars = (top + DOLLAR - 1n) / DOLLAR;
  const step = STEPS.find((s) => dollars <= s * 4n) ?? 100n;
  const highest = ((dollars + step - 1n) / step) * step;
  const round = (n: number) => Math.round(n * 10) / 10;

  const yTicks: bigint[] = [];
  for (let t = 0n; t <= highest; t += step) yTicks.push(t * DOLLAR);

  // The ends always, and the days between them that have room for a label.
  const span = Math.max(1, end - start);
  const days = Math.max(1, Math.round(span / DAY));
  const count = Math.min(days, Math.max(1, Math.floor(innerWidth / 96)));
  const xTicks = span < DAY ? [start] : Array.from({ length: count + 1 }, (_, i) => Math.round(start + (span * i) / count));

  return {
    x: (time: number) => round(margin.left + (Math.min(Math.max(time, start), end) - start) / span * innerWidth),
    y: (amount: bigint) => round(margin.top + innerHeight - (Number(amount / 10n ** 12n) / Number((highest * DOLLAR) / 10n ** 12n)) * innerHeight),
    yTicks,
    xTicks,
  };
}
