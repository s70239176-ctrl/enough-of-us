import { describe, expect, it } from 'vitest';
import { checkReceiveAddress } from '../lib/zcash';
import { ESTIMATE_FORWARDER, ESTIMATE_ZADDR } from './chain';

describe('estimate placeholders', () => {
  it('use a valid shielded-only address, so estimates never need the contributor’s own', () => {
    expect(checkReceiveAddress(ESTIMATE_ZADDR).level).toBe('ok');
    expect(ESTIMATE_FORWARDER).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });
});
