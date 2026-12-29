/**
 * One mainnet address of each kind a Zcash wallet can show, built from the receivers in the official ZIP-316 test
 * vectors. Their keys come from a published test seed, so they belong to nobody. Tests only.
 */
import { base58CheckEncode, bech32Encode, convertBits, f4jumble } from '../zcash';
import fixture from './zip316-unified-address-vectors.json';

export interface Item {
  typecode: number;
  data: Uint8Array;
}

function compactSize(n: number): number[] {
  if (n < 0xfd) return [n];
  if (n <= 0xffff) return [0xfd, n & 0xff, n >> 8];
  return [0xfe, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, n >>> 24];
}

/** The forward direction of ZIP-316 encoding. `prefix` is u, or one of ZIP 316 Revision 2's: zu (shielded only) and tu (has a transparent part). */
export function encodeUnified(items: Item[], prefix: 'u' | 'zu' | 'tu' = 'u'): string {
  const bytes: number[] = [];
  for (const { typecode, data } of [...items].sort((a, b) => a.typecode - b.typecode)) {
    bytes.push(...compactSize(typecode), ...compactSize(data.length), ...data);
  }
  const padding = new Uint8Array(16);
  padding.set(new TextEncoder().encode(prefix));
  const jumbled = f4jumble(Uint8Array.from([...bytes, ...padding]));
  return bech32Encode(prefix, convertBits(jumbled, 8, 5, true)!, 'bech32m');
}

type Field = 'p2pkh_bytes' | 'sapling_raw_addr' | 'orchard_raw_addr';
const receiver = (field: Field) =>
  Uint8Array.from(fixture.vectors.find((v) => v[field])![field]!.match(/../g)!, (byte) => parseInt(byte, 16));

const p2pkh = { typecode: 0x00, data: receiver('p2pkh_bytes') };
const sapling = { typecode: 0x02, data: receiver('sapling_raw_addr') };
const orchard = { typecode: 0x03, data: receiver('orchard_raw_addr') };
/** ZIP 273's post-quantum transparent receiver. The content is made up: only its kind matters here. */
const postQuantum = { typecode: 0x04, data: new Uint8Array(32).fill(7) };

export const ADDRESS_KINDS = {
  orchard: encodeUnified([orchard]),
  orchardAndSapling: encodeUnified([orchard, sapling]),
  orchardAndTransparent: encodeUnified([orchard, p2pkh]),
  saplingInUnified: encodeUnified([sapling]),
  sapling: bech32Encode('zs', convertBits(sapling.data, 8, 5, true)!, 'bech32'),
  shieldedRevision2: encodeUnified([orchard], 'zu'),
  quantumSafe: encodeUnified([postQuantum], 'tu'),
  transparent: base58CheckEncode(Uint8Array.from([0x1c, 0xb8, ...p2pkh.data])),
};
