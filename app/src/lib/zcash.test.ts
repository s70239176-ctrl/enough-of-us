import { describe, expect, it } from 'vitest';
import {
  base58CheckDecode,
  base58CheckEncode,
  bech32Decode,
  bech32Encode,
  checkReceiveAddress,
  convertBits,
  decodeUnifiedAddress,
  f4jumble,
  f4jumbleInverse,
  inspectZcashAddress,
} from './zcash';
import fixture from './__fixtures__/zip316-unified-address-vectors.json';

const hex = (bytes: Uint8Array | undefined) =>
  bytes === undefined ? null : Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (h: string) => Uint8Array.from(h.match(/../g)!.map((b) => parseInt(b, 16)));

/** The forward direction of ZIP-316 encoding, used to prove decode(encode(x)) and to build Sapling/transparent cases. */
function compactSize(n: number): number[] {
  if (n < 0xfd) return [n];
  if (n <= 0xffff) return [0xfd, n & 0xff, n >> 8];
  return [0xfe, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, n >>> 24];
}

function encodeUnified(items: { typecode: number; data: Uint8Array }[]): string {
  const bytes: number[] = [];
  for (const { typecode, data } of [...items].sort((a, b) => a.typecode - b.typecode)) {
    bytes.push(...compactSize(typecode), ...compactSize(data.length), ...data);
  }
  const padding = new Uint8Array(16);
  padding[0] = 'u'.charCodeAt(0);
  const jumbled = f4jumble(Uint8Array.from([...bytes, ...padding]));
  return bech32Encode('u', convertBits(jumbled, 8, 5, true)!, 'bech32m');
}

describe('bech32 / bech32m (BIP-173, BIP-350 test vectors)', () => {
  // Copied from the BIP texts (bitcoin/bips, bip-0173.mediawiki and bip-0350.mediawiki).
  const validBech32 = [
    'A12UEL5L',
    'a12uel5l',
    'an83characterlonghumanreadablepartthatcontainsthenumber1andtheexcludedcharactersbio1tt5tgs',
    'abcdef1qpzry9x8gf2tvdw0s3jn54khce6mua7lmqqqxw',
    '11qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqc8247j',
    'split1checkupstagehandshakeupstreamerranterredcaperred2y9e3w',
    '?1ezyfcl',
  ];
  const validBech32m = [
    'A1LQFN3A',
    'a1lqfn3a',
    'an83characterlonghumanreadablepartthatcontainsthetheexcludedcharactersbioandnumber11sg7hg6',
    'abcdef1l7aum6echk45nj3s0wdvt2fg8x9yrzpqzd3ryx',
    '11llllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllludsr8',
    'split1checkupstagehandshakeupstreamerranterredcaperredlc445v',
    '?1v759aa',
  ];
  // The 90-character limit is deliberately not enforced: unified addresses are longer by design (ZIP-316).
  const invalid = [
    ' 1nwldj5',
    '\x7f1axkwrx',
    '\x801eym55h',
    'pzry9x0s0muk',
    '1pzry9x0s0muk',
    'x1b4n0q5v',
    'li1dgmt3',
    'de1lg7wt\xff',
    'A1G7SGD8',
    '10a06t8',
    '1qzzfhee',
    ' 1xj0phk',
    'qyrz8wqd2c9m',
    '1qyrz8wqd2c9m',
    'y1b0jsk6g',
    'lt1igcx5c0',
    'in1muywd',
    'mm1crxm3i',
    'au1s5cgom',
    'M1VUXWEZ',
    '16plkw9',
    '1p2gdwpf',
  ];

  it.each(validBech32)('accepts bech32 %s', (s) => expect(bech32Decode(s)?.variant).toBe('bech32'));
  it.each(validBech32m)('accepts bech32m %s', (s) => expect(bech32Decode(s)?.variant).toBe('bech32m'));
  it.each(invalid)('rejects %j', (s) => expect(bech32Decode(s)).toBeNull());

  it('round-trips through encode', () => {
    for (const s of [...validBech32, ...validBech32m]) {
      const d = bech32Decode(s)!;
      expect(bech32Encode(d.hrp, d.words, d.variant)).toBe(s.toLowerCase());
    }
  });

  it('detects any single-character change', () => {
    const s = 'abcdef1l7aum6echk45nj3s0wdvt2fg8x9yrzpqzd3ryx';
    for (let i = 7; i < s.length; i++) {
      const swapped = s.slice(0, i) + (s[i] === 'q' ? 'p' : 'q') + s.slice(i + 1);
      expect(bech32Decode(swapped)).toBeNull();
    }
  });
});

describe('F4Jumble', () => {
  it('is invertible at every length boundary', () => {
    for (const length of [48, 63, 64, 65, 127, 128, 129, 200, 1000]) {
      const message = Uint8Array.from({ length }, (_, i) => (i * 37 + length) & 0xff);
      const jumbled = f4jumble(message);
      expect(jumbled).not.toEqual(message);
      expect(f4jumbleInverse(jumbled)).toEqual(message);
    }
  });

  it('refuses lengths ZIP-316 does not allow', () => {
    expect(() => f4jumble(new Uint8Array(47))).toThrow(RangeError);
  });
});

describe('unified addresses (ZIP-316 official test vectors)', () => {
  it.each(fixture.vectors.map((v) => [v.unified_addr.slice(0, 16) + '…', v] as const))(
    'decodes %s into exactly its receivers',
    (_label, v) => {
      const ua = decodeUnifiedAddress(v.unified_addr);
      expect(ua).not.toBeNull();
      expect(hex(ua!.receivers.p2pkh)).toBe(v.p2pkh_bytes);
      expect(hex(ua!.receivers.p2sh)).toBe(v.p2sh_bytes);
      expect(hex(ua!.receivers.sapling)).toBe(v.sapling_raw_addr);
      expect(hex(ua!.receivers.orchard)).toBe(v.orchard_raw_addr);
      if (v.unknown_typecode === null) {
        expect(ua!.unknown).toEqual([]);
      } else {
        expect(ua!.unknown).toHaveLength(1);
        expect(ua!.unknown[0]!.typecode).toBe(v.unknown_typecode);
        expect(hex(ua!.unknown[0]!.data)).toBe(v.unknown_bytes);
      }
    },
  );

  it('re-encodes each vector to the identical string', () => {
    for (const v of fixture.vectors) {
      const items: { typecode: number; data: Uint8Array }[] = [];
      if (v.p2pkh_bytes) items.push({ typecode: 0, data: fromHex(v.p2pkh_bytes) });
      if (v.p2sh_bytes) items.push({ typecode: 1, data: fromHex(v.p2sh_bytes) });
      if (v.sapling_raw_addr) items.push({ typecode: 2, data: fromHex(v.sapling_raw_addr) });
      if (v.orchard_raw_addr) items.push({ typecode: 3, data: fromHex(v.orchard_raw_addr) });
      if (v.unknown_typecode !== null) items.push({ typecode: v.unknown_typecode, data: fromHex(v.unknown_bytes!) });
      expect(encodeUnified(items)).toBe(v.unified_addr);
    }
  });

  it('rejects corrupted, truncated and wrong-network addresses', () => {
    const good = fixture.vectors.find((v) => v.orchard_raw_addr && v.sapling_raw_addr && !v.p2pkh_bytes)!.unified_addr;
    expect(decodeUnifiedAddress(good)).not.toBeNull();
    expect(decodeUnifiedAddress(good.slice(0, -1))).toBeNull();
    expect(decodeUnifiedAddress(good.slice(0, 20) + (good[20] === 'q' ? 'p' : 'q') + good.slice(21))).toBeNull();
    expect(decodeUnifiedAddress('utest' + good.slice(1))).toBeNull();
  });

  it('rejects a well-formed address whose receivers break ZIP-316 rules', () => {
    const p2pkh = { typecode: 0, data: new Uint8Array(20).fill(1) };
    const p2sh = { typecode: 1, data: new Uint8Array(20).fill(2) };
    const sapling = { typecode: 2, data: new Uint8Array(43).fill(3) };
    expect(decodeUnifiedAddress(encodeUnified([sapling, p2pkh]))).not.toBeNull();
    expect(decodeUnifiedAddress(encodeUnified([p2pkh, p2sh, sapling]))).toBeNull(); // both transparent kinds
    expect(decodeUnifiedAddress(encodeUnified([p2pkh, { typecode: 1, data: new Uint8Array(20) }]))).toBeNull();
    expect(decodeUnifiedAddress(encodeUnified([{ typecode: 2, data: new Uint8Array(42) }, p2pkh]))).toBeNull(); // bad length
  });
});

describe('inspectZcashAddress and checkReceiveAddress', () => {
  const byKinds = (want: string[]) =>
    fixture.vectors.find((v) => {
      const have = [
        v.p2pkh_bytes && 'p2pkh',
        v.sapling_raw_addr && 'sapling',
        v.orchard_raw_addr && 'orchard',
        v.unknown_typecode !== null && 'unknown',
      ].filter(Boolean);
      return have.sort().join() === [...want].sort().join();
    })!.unified_addr;

  const shieldedOnly = byKinds(['orchard', 'sapling']);
  const withTransparent = byKinds(['orchard', 'sapling', 'p2pkh']);
  const saplingBytes = fromHex(fixture.vectors.find((v) => v.sapling_raw_addr)!.sapling_raw_addr!);
  const zs = bech32Encode('zs', convertBits(saplingBytes, 8, 5, true)!, 'bech32');
  const p2pkhBytes = fromHex(fixture.vectors.find((v) => v.p2pkh_bytes)!.p2pkh_bytes!);
  const t1 = base58CheckEncode(Uint8Array.from([0x1c, 0xb8, ...p2pkhBytes]));
  const t3 = base58CheckEncode(Uint8Array.from([0x1c, 0xbd, ...p2pkhBytes]));

  it('classifies every kind', () => {
    expect(inspectZcashAddress(shieldedOnly)).toMatchObject({
      kind: 'unified',
      receivers: ['orchard', 'sapling'],
      shielded: true,
      transparent: false,
    });
    expect(inspectZcashAddress(withTransparent)).toMatchObject({ shielded: true, transparent: true });
    expect(zs.startsWith('zs1')).toBe(true);
    expect(inspectZcashAddress(zs)).toMatchObject({ kind: 'sapling', shielded: true, transparent: false });
    expect(t1.startsWith('t1')).toBe(true);
    expect(t3.startsWith('t3')).toBe(true);
    expect(inspectZcashAddress(t1)).toMatchObject({ kind: 'transparent', receivers: ['p2pkh'] });
    expect(inspectZcashAddress(t3)).toMatchObject({ kind: 'transparent', receivers: ['p2sh'] });
    const tex = bech32Encode('tex', convertBits(p2pkhBytes, 8, 5, true)!, 'bech32m');
    expect(inspectZcashAddress(tex)).toMatchObject({ kind: 'tex', transparent: true, shielded: false });
  });

  it('tolerates surrounding whitespace from copy and paste', () => {
    expect(inspectZcashAddress(`  ${shieldedOnly}\n`)).not.toBeNull();
  });

  it('rejects near misses', () => {
    expect(inspectZcashAddress(t1.slice(0, -1) + (t1.endsWith('a') ? 'b' : 'a'))).toBeNull();
    expect(base58CheckDecode('0OIl')).toBeNull();
    expect(inspectZcashAddress('0x55d398326f99059fF775485246999027B3197955')).toBeNull();
    expect(inspectZcashAddress(bech32Encode('zs', convertBits(saplingBytes.subarray(1), 8, 5, true)!, 'bech32'))).toBeNull();
    expect(inspectZcashAddress(bech32Encode('zs', convertBits(saplingBytes, 8, 5, true)!, 'bech32m'))).toBeNull();
  });

  it('gives the contributor a clear verdict', () => {
    expect(checkReceiveAddress(shieldedOnly).level).toBe('ok');
    expect(checkReceiveAddress(zs).level).toBe('ok');
    expect(checkReceiveAddress(withTransparent).level).toBe('warn');
    expect(checkReceiveAddress(t1)).toMatchObject({ level: 'error' });
    expect(checkReceiveAddress(t1).message).toMatch(/public/);
    expect(checkReceiveAddress('').level).toBe('error');
    expect(checkReceiveAddress('utest1abc').message).toMatch(/testnet/);
    expect(checkReceiveAddress('hello').message).toMatch(/isn't a valid Zcash address/);
  });
});
