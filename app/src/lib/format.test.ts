import { describe, expect, it } from 'vitest';
import { alignZec, formatDuration, formatTimeLeft, formatUsd, formatUsdShort, plainText, shortHex } from './format';
import { contributionWindow, progress } from './pot';

const USDT = 10n ** 18n;

describe('formatUsd', () => {
  it('rounds down to the cent and groups thousands', () => {
    expect(formatUsd(5n * USDT)).toBe('$5.00');
    expect(formatUsd(4_786_934_504_000_000_000n)).toBe('$4.78');
    expect(formatUsd(1_234_567n * USDT)).toBe('$1,234,567.00');
    expect(formatUsd(1n)).toBe('$0.00');
    expect(formatUsd(-25n * USDT)).toBe('-$25.00');
    expect(formatUsd(500n, 2)).toBe('$5.00');
    expect(formatUsd(5n, 0)).toBe('$5.00');
  });
  it('drops cents only when there are none', () => {
    expect(formatUsdShort(25n * USDT)).toBe('$25');
    expect(formatUsdShort(25n * USDT + 10n ** 16n)).toBe('$25.01');
  });
});

describe('alignZec', () => {
  it('pads to eight decimals and never changes the value', () => {
    expect(alignZec('0.0166236')).toBe('0.01662360');
    expect(alignZec('0.04155901')).toBe('0.04155901');
    expect(alignZec('2')).toBe('2.00000000');
  });
});

describe('formatTimeLeft', () => {
  it('speaks in the largest sensible units', () => {
    expect(formatTimeLeft(100, 100)).toBe('ended');
    expect(formatTimeLeft(130, 100)).toBe('less than a minute left');
    expect(formatTimeLeft(100 + 14 * 60, 100)).toBe('14 min left');
    expect(formatTimeLeft(100 + 3600 + 5 * 60, 100)).toBe('1 h 5 min left');
    expect(formatTimeLeft(100 + 7200, 100)).toBe('2 h left');
    expect(formatTimeLeft(100 + 86_400, 100)).toBe('1 day left');
    expect(formatTimeLeft(100 + 2 * 86_400 + 3 * 3600, 100)).toBe('2 days 3 h left');
  });
});

describe('pot helpers', () => {
  it('closes contributions before the deadline, when a swap might land too late', () => {
    const now = 1_000_000;
    expect(contributionWindow({ status: 'open', deadline: now + 3600 }, now).open).toBe(true);
    expect(contributionWindow({ status: 'open', deadline: now + 10 * 60 }, now)).toMatchObject({ open: false });
    expect(contributionWindow({ status: 'goalMet', deadline: now + 3600 }, now).reason).toMatch(/reached its goal/);
    expect(contributionWindow({ status: 'failed', deadline: now - 1 }, now).reason).toMatch(/take their money back/);
    expect(contributionWindow({ status: 'released', deadline: now + 1 }, now).reason).toMatch(/paid out/);
  });
  it('reports progress between 0 and 1', () => {
    expect(progress({ raised: 0n, goal: 25n })).toBe(0);
    expect(progress({ raised: 10n, goal: 25n })).toBe(0.4);
    expect(progress({ raised: 30n, goal: 25n })).toBe(1);
    expect(progress({ raised: 1n, goal: 0n })).toBe(0);
  });
  it('shortens hex for display', () => {
    expect(shortHex('0x6A31Cb5CA3e31B5C080E6e0c4efE9Ab134f39917')).toBe('0x6A31…9917');
    expect(shortHex('0x1234')).toBe('0x1234');
  });
});

describe('formatDuration', () => {
  it('never says "1 minutes"', () => {
    expect(formatDuration(5)).toBe('under a minute');
    expect(formatDuration(59)).toBe('under a minute');
    expect(formatDuration(60)).toBe('about 1 minute');
    expect(formatDuration(89)).toBe('about 1 minute');
    expect(formatDuration(460)).toBe('about 8 minutes');
  });
});

describe('text written by strangers', () => {
  it('loses the invisible characters that can turn a line around', () => {
    expect(plainText('Pays \u202eecila\u202c only')).toBe('Pays ecila only');
    expect(plainText('\u2066Legal fund\u2069\u0007 ')).toBe('Legal fund');
  });

  it('keeps ordinary text in any script, and line breaks', () => {
    for (const text of ['Tenants’ repair case', 'صندوق الدفاع القانوني', '法律辩护基金', 'One\nTwo']) expect(plainText(text)).toBe(text);
  });
});
