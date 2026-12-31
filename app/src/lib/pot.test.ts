import { describe, expect, it } from 'vitest';
import { CONTRIBUTION_CUTOFF_SECONDS, FUND_DURATIONS } from './constants';
import { allRefunded, contributionWindow, progress } from './pot';

const NOW = 1_800_000_000;

describe('when a fund takes contributions', () => {
  it.each(FUND_DURATIONS)('a fund opened for $label can accept money', ({ seconds }) => {
    // Twenty minutes to spare: time to read the page, save the slip and pay.
    expect(seconds).toBeGreaterThanOrEqual(CONTRIBUTION_CUTOFF_SECONDS + 20 * 60);
    expect(contributionWindow({ status: 'open', deadline: NOW + seconds }, NOW).open).toBe(true);
  });

  it('stops when a payment might not arrive before the deadline', () => {
    const at = (left: number) => contributionWindow({ status: 'open', deadline: NOW + left }, NOW);
    expect(at(CONTRIBUTION_CUTOFF_SECONDS).open).toBe(true);
    expect(at(CONTRIBUTION_CUTOFF_SECONDS - 1)).toEqual({ open: false, reason: expect.stringContaining('Too close to the deadline') });
  });

  it.each(['goalMet', 'released', 'failed'] as const)('refuses money once the fund is %s, and says why', (status) => {
    const { open, reason } = contributionWindow({ status, deadline: NOW + 86_400 }, NOW);
    expect(open).toBe(false);
    expect(reason).not.toBe('');
  });
});

describe('progress', () => {
  it('is a share of the goal that never passes 1', () => {
    expect(progress({ raised: 0n, goal: 60n })).toBe(0);
    expect(progress({ raised: 35n, goal: 60n })).toBeCloseTo(0.583, 3);
    expect(progress({ raised: 85n, goal: 60n })).toBe(1);
    expect(progress({ raised: 1n, goal: 0n })).toBe(0);
  });
});

describe('a missed fund that has paid everyone back', () => {
  it('counts only once nothing is left to take', () => {
    expect(allRefunded({ status: 'failed', refundedTotal: 5n, balance: 0n })).toBe(true);
    expect(allRefunded({ status: 'failed', refundedTotal: 5n, balance: 5n })).toBe(false);
  });

  it('is not claimed for a fund nobody paid into, or one that paid its payee', () => {
    expect(allRefunded({ status: 'failed', refundedTotal: 0n, balance: 0n })).toBe(false);
    expect(allRefunded({ status: 'released', refundedTotal: 5n, balance: 0n })).toBe(false);
  });
});
