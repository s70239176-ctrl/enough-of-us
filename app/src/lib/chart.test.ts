import { describe, expect, it } from 'vitest';
import { balances, chartScale, raisedOverTime } from './chart';
import type { LedgerLine } from './pot';

const usd = (n: number) => BigInt(n) * 10n ** 18n;
const DAY = 86_400;
const lines: LedgerLine[] = [
  { kind: 'contribution', time: 100, amount: usd(10) },
  { kind: 'contribution', time: 200, amount: usd(5) },
  { kind: 'late', time: 900, amount: usd(25) },
  { kind: 'refund', time: 950, amount: usd(10) },
];
const box = { width: 700, height: 236, margin: { top: 26, right: 14, bottom: 32, left: 42 } };

describe('raisedOverTime', () => {
  it('adds up contributions only: late money never counts, and refunds never lower the total', () => {
    expect(raisedOverTime(lines).map((p) => p.total)).toEqual([usd(10), usd(15)]);
  });
});

describe('balances', () => {
  it('follows the money in and out', () => {
    expect(balances(lines)).toEqual([usd(10), usd(15), usd(40), usd(30)]);
    expect(balances([lines[0]!, { kind: 'release', time: 300, amount: usd(10) }]).at(-1)).toBe(0n);
  });
});

describe('chartScale', () => {
  it.each([1, 5, 10, 25, 40, 60, 65, 99, 100])('has round ticks that reach a goal of $%i', (goal) => {
    const { y, yTicks } = chartScale({ start: 0, end: 5 * DAY, top: usd(goal), ...box });
    expect(yTicks.length).toBeGreaterThanOrEqual(2);
    expect(yTicks.length).toBeLessThanOrEqual(5);
    expect(yTicks.at(-1)! >= usd(goal)).toBe(true);
    expect(y(0n)).toBe(box.height - box.margin.bottom);
    expect(y(yTicks.at(-1)!)).toBe(box.margin.top);
  });

  it('keeps every time inside the plot', () => {
    const { x, xTicks } = chartScale({ start: 1000, end: 1000 + 5 * DAY, top: usd(60), ...box });
    expect(x(0)).toBe(box.margin.left);
    expect(x(1000 + 99 * DAY)).toBe(box.width - box.margin.right);
    expect(xTicks[0]).toBe(1000);
    expect(xTicks.at(-1)).toBe(1000 + 5 * DAY);
  });

  it('labels a fund that lasts under a day once, since both ends share a date', () => {
    expect(chartScale({ start: 0, end: 3600, top: usd(5), ...box }).xTicks).toHaveLength(1);
  });

  it('shows no more dates than fit', () => {
    expect(chartScale({ start: 0, end: 30 * DAY, top: usd(5), ...box, width: 330 }).xTicks.length).toBeLessThanOrEqual(3);
  });
});
