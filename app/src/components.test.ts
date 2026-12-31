import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Ledger } from './components';
import type { LedgerLine } from './lib/pot';

const USD = 10n ** 18n;
const PAYEE = '0x1111111111111111111111111111111111111111';
const render = (lines: LedgerLine[], latest?: number) => renderToStaticMarkup(createElement(Ledger, { lines, payee: PAYEE, ...(latest ? { latest } : {}) }));
const rows = (html: string) => html.split('<tbody>')[1]?.split('</tbody>')[0]?.split('<tr').length;

describe('a fund’s statement', () => {
  const real: LedgerLine = { kind: 'contribution', time: 1_800_000_000, amount: 5n * USD };
  const speck: LedgerLine = { kind: 'contribution', time: 1_800_000_100, amount: 1n };

  it('isn’t buried by specks of money, and says how many it left out', () => {
    const html = render([real, ...Array<LedgerLine>(500).fill(speck)]);
    expect(rows(html)).toBe(2); // one row, split in two around it
    expect(html).toContain('500 payments of less than $1 are not listed.');
    expect(render([real, speck], 4)).toContain('$5.00');
  });

  it('says nothing about specks when there are none', () => {
    expect(render([real])).not.toContain('not listed');
  });

  it('lists a payout whatever its size', () => {
    expect(rows(render([real, { kind: 'release', time: 1_800_000_200, amount: 1n }]))).toBe(3);
  });
});
