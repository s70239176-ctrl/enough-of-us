import { describe, expect, it } from 'vitest';
import { privateKeyToAddress } from 'viem/accounts';
import { ENGRAVING_RADIUS, engraveSeal, engraveStrip } from './engraving';

const addresses = Array.from({ length: 200 }, (_, i) => privateKeyToAddress(`0x${(i + 1).toString(16).padStart(64, '0')}`));
const numbers = (path: string) => [...path.matchAll(/-?\d+\.\d+/g)].map((m) => Number(m[0]));

describe('engravings', () => {
  it('draws the same address the same way every time', () => {
    expect(engraveSeal(addresses[0]!)).toEqual(engraveSeal(addresses[0]!));
    expect(engraveSeal(addresses[0]!.toLowerCase() as `0x${string}`)).toEqual(engraveSeal(addresses[0]!));
    expect(engraveStrip(addresses[0]!)).toEqual(engraveStrip(addresses[0]!));
  });

  it('draws every address differently', () => {
    expect(new Set(addresses.map((a) => JSON.stringify(engraveSeal(a)))).size).toBe(addresses.length);
  });

  it('never draws outside the circle, and always fills it', () => {
    for (const address of addresses) {
      const radii = engraveSeal(address).map((ring) => {
        const n = numbers(ring.path);
        return Math.max(...n.map((x, i) => (i % 2 === 0 ? Math.hypot(x, n[i + 1]!) : 0)));
      });
      expect(Math.max(...radii)).toBeCloseTo(ENGRAVING_RADIUS, 1);
    }
  });

  it('thins the lines at small sizes', () => {
    for (const address of addresses.slice(0, 20)) {
      const lines = (d: 'fine' | 'small') => engraveSeal(address, d).reduce((n, r) => n + r.turns.length, 0);
      expect(lines('small')).toBeLessThan(lines('fine'));
    }
  });

  it('makes a border tile that joins itself and stays inside its height', () => {
    for (const address of addresses) {
      const strip = engraveStrip(address, 16);
      for (const path of strip.paths) {
        const n = numbers(path);
        expect(n.at(-1)).toBeCloseTo(n[1]!, 1);
        const heights = n.filter((_, i) => i % 2 === 1);
        expect(Math.min(...heights)).toBeGreaterThanOrEqual(0);
        expect(Math.max(...heights)).toBeLessThanOrEqual(16);
      }
    }
  });
});
