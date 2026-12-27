import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/zip316-unified-address-vectors.json';
import { SAMPLE_SHIELDED_ADDRESSES } from './sampleAddresses';
import { checkReceiveAddress } from './zcash';

describe('practice sample addresses', () => {
  it('are the official ZIP-316 vectors they claim to be', () => {
    expect(SAMPLE_SHIELDED_ADDRESSES.contribution).toBe(fixture.vectors[2]!.unified_addr);
    expect(SAMPLE_SHIELDED_ADDRESSES.refund).toBe(fixture.vectors[6]!.unified_addr);
  });

  it('are shielded-only and differ, so the refund step accepts the second after the first', () => {
    expect(checkReceiveAddress(SAMPLE_SHIELDED_ADDRESSES.contribution).level).toBe('ok');
    expect(checkReceiveAddress(SAMPLE_SHIELDED_ADDRESSES.refund).level).toBe('ok');
    expect(SAMPLE_SHIELDED_ADDRESSES.refund).not.toBe(SAMPLE_SHIELDED_ADDRESSES.contribution);
  });
});
