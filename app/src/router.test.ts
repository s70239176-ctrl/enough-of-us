import { describe, expect, it } from 'vitest';
import { href, parseHash, type Route } from './router';

const POT = '0xeFf456dc27FA93cb0dA7f120482BD42B04f6B77b';

describe('hash routes', () => {
  it.each<[string, boolean, Route]>([
    ['', false, { page: 'home' }],
    ['#/', false, { page: 'home' }],
    ['#/practice', true, { page: 'home' }],
    ['#/slips', false, { page: 'slips' }],
    ['#/practice/create', true, { page: 'create' }],
    ['#/proof', false, { page: 'proof' }],
    [`#/fund/${POT.toLowerCase()}`, false, { page: 'pot', pot: POT }],
    [`#/practice/fund/${POT}/cheat`, true, { page: 'pot', pot: POT, cheat: true }],
    [`#/practice/fund/${POT}/contribute`, true, { page: 'contribute', pot: POT }],
    ['#/fund/not-an-address', false, { page: 'notFound' }],
    [`#/fund/${POT}/elsewhere`, false, { page: 'notFound' }],
    ['#/nowhere', false, { page: 'notFound' }],
  ])('%s', (hash, practice, route) => {
    expect(parseHash(hash)).toEqual({ practice, route });
  });

  it('round-trips every route in both modes', () => {
    const routes: Route[] = [
      { page: 'home' },
      { page: 'pot', pot: POT },
      { page: 'pot', pot: POT, cheat: true },
      { page: 'contribute', pot: POT },
      { page: 'slips' },
      { page: 'create' },
      { page: 'proof' },
    ];
    for (const practice of [false, true]) {
      for (const route of routes) expect(parseHash(href(route, practice))).toEqual({ practice, route });
    }
  });
});
