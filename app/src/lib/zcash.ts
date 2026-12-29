/**
 * Zcash address checks, done in the browser before an address is sent anywhere.
 *
 * Why this matters here: refunds and unused ZEC go to an address the contributor pastes, and the NEAR Intents
 * explorer shows that address publicly. A unified address can bundle a transparent receiver alongside its shielded
 * ones, and a sender that can't pay shielded may pay the transparent part instead, which is public on the Zcash
 * chain. So we decode unified addresses (ZIP-316: bech32m + F4Jumble) and tell the contributor exactly which
 * receivers an address contains before they rely on it.
 *
 * Mainnet only. Tested against the official ZIP-316 test vectors (src/lib/zcash.test.ts).
 */
import { blake2b } from '@noble/hashes/blake2';
import { sha256 } from '@noble/hashes/sha2';

// ------------------------------------------------------------------------------------------------ bech32 / bech32m

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3] as const;
const BECH32_CONST = 1;
const BECH32M_CONST = 0x2bc830a3;

export type Bech32Variant = 'bech32' | 'bech32m';

function polymod(values: readonly number[]): number {
  let chk = 1;
  for (const value of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GENERATOR[i]!;
  }
  return chk >>> 0;
}

function hrpExpand(hrp: string): number[] {
  const out: number[] = [];
  for (const c of hrp) out.push(c.charCodeAt(0) >> 5);
  out.push(0);
  for (const c of hrp) out.push(c.charCodeAt(0) & 31);
  return out;
}

/** Decodes a bech32 or bech32m string (BIP-173 / BIP-350), without the 90-character limit unified addresses exceed. */
export function bech32Decode(input: string): { hrp: string; words: number[]; variant: Bech32Variant } | null {
  if (input !== input.toLowerCase() && input !== input.toUpperCase()) return null;
  const s = input.toLowerCase();
  const sep = s.lastIndexOf('1');
  if (sep < 1 || sep + 7 > s.length) return null;
  const hrp = s.slice(0, sep);
  for (const c of hrp) {
    const code = c.charCodeAt(0);
    if (code < 33 || code > 126) return null;
  }
  const words: number[] = [];
  for (const c of s.slice(sep + 1)) {
    const v = CHARSET.indexOf(c);
    if (v === -1) return null;
    words.push(v);
  }
  const check = polymod([...hrpExpand(hrp), ...words]);
  const variant: Bech32Variant | null =
    check === BECH32_CONST ? 'bech32' : check === BECH32M_CONST ? 'bech32m' : null;
  if (!variant) return null;
  return { hrp, words: words.slice(0, -6), variant };
}

export function bech32Encode(hrp: string, words: readonly number[], variant: Bech32Variant): string {
  const constant = variant === 'bech32' ? BECH32_CONST : BECH32M_CONST;
  const mod = polymod([...hrpExpand(hrp), ...words, 0, 0, 0, 0, 0, 0]) ^ constant;
  const checksum = Array.from({ length: 6 }, (_, i) => (mod >>> (5 * (5 - i))) & 31);
  return hrp + '1' + [...words, ...checksum].map((w) => CHARSET[w]).join('');
}

/** Regroups bits (e.g. 5-bit bech32 words to bytes). Returns null on non-zero or excess padding when `pad` is false. */
export function convertBits(data: ArrayLike<number>, from: number, to: number, pad: boolean): number[] | null {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  const maxv = (1 << to) - 1;
  for (let i = 0; i < data.length; i++) {
    const value = data[i]!;
    if (value < 0 || value >> from !== 0) return null;
    acc = (acc << from) | value;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >> bits) & maxv);
    }
  }
  if (pad) {
    if (bits > 0) out.push((acc << (to - bits)) & maxv);
  } else if (bits >= from || ((acc << (to - bits)) & maxv) !== 0) {
    return null;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ base58check

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58Decode(input: string): Uint8Array | null {
  let num = 0n;
  for (const c of input) {
    const v = BASE58.indexOf(c);
    if (v === -1) return null;
    num = num * 58n + BigInt(v);
  }
  const bytes: number[] = [];
  while (num > 0n) {
    bytes.unshift(Number(num & 0xffn));
    num >>= 8n;
  }
  for (const c of input) {
    if (c !== '1') break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

export function base58Encode(bytes: Uint8Array): string {
  let num = 0n;
  for (const b of bytes) num = (num << 8n) | BigInt(b);
  let out = '';
  while (num > 0n) {
    out = BASE58[Number(num % 58n)] + out;
    num /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out;
}

function checksum4(payload: Uint8Array): Uint8Array {
  return sha256(sha256(payload)).subarray(0, 4);
}

export function base58CheckEncode(payload: Uint8Array): string {
  const full = new Uint8Array(payload.length + 4);
  full.set(payload);
  full.set(checksum4(payload), payload.length);
  return base58Encode(full);
}

export function base58CheckDecode(input: string): Uint8Array | null {
  const full = base58Decode(input);
  if (!full || full.length < 5) return null;
  const payload = full.subarray(0, -4);
  const expected = checksum4(payload);
  for (let i = 0; i < 4; i++) if (full[full.length - 4 + i] !== expected[i]) return null;
  return payload;
}

// ------------------------------------------------------------------------------------------------ F4Jumble (ZIP-316)

const F4_HASH_LEN = 64;
const MIN_JUMBLE_LEN = 48;
const MAX_JUMBLE_LEN = 4_194_368;

function personalization(tag: string, ...suffix: number[]): Uint8Array {
  const out = new Uint8Array(16);
  out.set(new TextEncoder().encode(tag));
  out.set(suffix, tag.length);
  return out;
}

function hashH(round: number, input: Uint8Array, outLen: number): Uint8Array {
  return blake2b(input, { dkLen: outLen, personalization: personalization('UA_F4Jumble_H', round, 0, 0) });
}

function hashG(round: number, input: Uint8Array, outLen: number): Uint8Array {
  const out = new Uint8Array(outLen);
  for (let j = 0; j * F4_HASH_LEN < outLen; j++) {
    const block = blake2b(input, {
      dkLen: F4_HASH_LEN,
      personalization: personalization('UA_F4Jumble_G', round, j & 0xff, j >> 8),
    });
    out.set(block.subarray(0, Math.min(F4_HASH_LEN, outLen - j * F4_HASH_LEN)), j * F4_HASH_LEN);
  }
  return out;
}

function xor(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i]! ^ b[i]!;
  return out;
}

function split(message: Uint8Array): [Uint8Array, Uint8Array] {
  if (message.length < MIN_JUMBLE_LEN || message.length > MAX_JUMBLE_LEN) throw new RangeError('F4Jumble length');
  const left = Math.min(F4_HASH_LEN, Math.floor(message.length / 2));
  return [message.subarray(0, left), message.subarray(left)];
}

export function f4jumble(message: Uint8Array): Uint8Array {
  const [a, b] = split(message);
  const x = xor(b, hashG(0, a, b.length));
  const y = xor(a, hashH(0, x, a.length));
  const d = xor(x, hashG(1, y, x.length));
  const c = xor(y, hashH(1, d, y.length));
  return concat(c, d);
}

export function f4jumbleInverse(message: Uint8Array): Uint8Array {
  const [c, d] = split(message);
  const y = xor(c, hashH(1, d, c.length));
  const x = xor(d, hashG(1, y, d.length));
  const a = xor(y, hashH(0, x, y.length));
  const b = xor(x, hashG(0, a, x.length));
  return concat(a, b);
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

// ------------------------------------------------------------------------------------------------ addresses

export type ReceiverKind = 'p2pkh' | 'p2sh' | 'sapling' | 'orchard';

export interface UnifiedAddress {
  receivers: Partial<Record<ReceiverKind, Uint8Array>>;
  unknown: { typecode: number; data: Uint8Array }[];
}

const TYPECODES: Record<number, { kind: ReceiverKind; length: number }> = {
  0x00: { kind: 'p2pkh', length: 20 },
  0x01: { kind: 'p2sh', length: 20 },
  0x02: { kind: 'sapling', length: 43 },
  0x03: { kind: 'orchard', length: 43 },
};

function readCompactSize(bytes: Uint8Array, offset: number): [value: number, next: number] | null {
  const first = bytes[offset];
  if (first === undefined) return null;
  if (first < 0xfd) return [first, offset + 1];
  const width = first === 0xfd ? 2 : first === 0xfe ? 4 : 8;
  if (offset + 1 + width > bytes.length) return null;
  let value = 0;
  for (let i = width - 1; i >= 0; i--) value = value * 256 + bytes[offset + 1 + i]!;
  const minimum = width === 2 ? 0xfd : width === 4 ? 0x10000 : 0x100000000;
  if (value < minimum || value > Number.MAX_SAFE_INTEGER) return null; // non-canonical
  return [value, offset + 1 + width];
}

/** Decodes a mainnet unified address into its receivers, or returns null if it isn't a valid one. */
export function decodeUnifiedAddress(input: string): UnifiedAddress | null {
  const decoded = bech32Decode(input.trim());
  if (!decoded || decoded.variant !== 'bech32m' || decoded.hrp !== 'u') return null;
  const bytes = convertBits(decoded.words, 5, 8, false);
  if (!bytes || bytes.length < MIN_JUMBLE_LEN || bytes.length > MAX_JUMBLE_LEN) return null;
  const raw = f4jumbleInverse(Uint8Array.from(bytes));

  const padding = raw.subarray(raw.length - 16);
  const expectedPadding = personalization('u');
  for (let i = 0; i < 16; i++) if (padding[i] !== expectedPadding[i]) return null;

  const body = raw.subarray(0, raw.length - 16);
  const result: UnifiedAddress = { receivers: {}, unknown: [] };
  let offset = 0;
  let lastTypecode = -1;
  while (offset < body.length) {
    const typecode = readCompactSize(body, offset);
    if (!typecode) return null;
    const length = readCompactSize(body, typecode[1]);
    if (!length) return null;
    const start = length[1];
    const end = start + length[0];
    if (end > body.length) return null;
    if (typecode[0] <= lastTypecode) return null; // ZIP-316: items in ascending typecode order, no duplicates
    lastTypecode = typecode[0];
    const data = body.slice(start, end);
    const known = TYPECODES[typecode[0]];
    if (known) {
      if (data.length !== known.length) return null;
      result.receivers[known.kind] = data;
    } else {
      result.unknown.push({ typecode: typecode[0], data });
    }
    offset = end;
  }
  if (result.receivers.p2pkh && result.receivers.p2sh) return null;
  if (!result.receivers.sapling && !result.receivers.orchard && result.unknown.length === 0) return null;
  return result;
}

export type ZcashAddressKind = 'unified' | 'sapling' | 'transparent' | 'tex';

export interface ZcashAddressInfo {
  kind: ZcashAddressKind;
  /** Receivers the address contains, most private first. */
  receivers: ReceiverKind[];
  /** True if a sender could pay this address shielded. */
  shielded: boolean;
  /** True if a sender could pay this address transparently (publicly). */
  transparent: boolean;
}

const T_ADDR_PREFIX: Record<string, ReceiverKind> = { '1cb8': 'p2pkh', '1cbd': 'p2sh' };

/** Identifies a mainnet Zcash address and what it can receive. Returns null for anything that isn't one. */
export function inspectZcashAddress(input: string): ZcashAddressInfo | null {
  const s = input.trim();
  if (s.startsWith('u1')) {
    const ua = decodeUnifiedAddress(s);
    if (!ua) return null;
    const order: ReceiverKind[] = ['orchard', 'sapling', 'p2sh', 'p2pkh'];
    const receivers = order.filter((k) => ua.receivers[k]);
    return {
      kind: 'unified',
      receivers,
      shielded: Boolean(ua.receivers.orchard || ua.receivers.sapling),
      transparent: Boolean(ua.receivers.p2pkh || ua.receivers.p2sh),
    };
  }
  if (s.startsWith('zs1')) {
    const decoded = bech32Decode(s);
    if (!decoded || decoded.variant !== 'bech32' || decoded.hrp !== 'zs') return null;
    const bytes = convertBits(decoded.words, 5, 8, false);
    if (!bytes || bytes.length !== 43) return null;
    return { kind: 'sapling', receivers: ['sapling'], shielded: true, transparent: false };
  }
  if (s.startsWith('tex1')) {
    const decoded = bech32Decode(s);
    if (!decoded || decoded.variant !== 'bech32m' || decoded.hrp !== 'tex') return null;
    const bytes = convertBits(decoded.words, 5, 8, false);
    if (!bytes || bytes.length !== 20) return null;
    return { kind: 'tex', receivers: ['p2pkh'], shielded: false, transparent: true };
  }
  if (s.startsWith('t')) {
    const payload = base58CheckDecode(s);
    if (!payload || payload.length !== 22) return null;
    const prefix = Array.from(payload.subarray(0, 2), (b) => b.toString(16).padStart(2, '0')).join('');
    const kind = T_ADDR_PREFIX[prefix];
    if (!kind) return null;
    return { kind: 'transparent', receivers: [kind], shielded: false, transparent: true };
  }
  return null;
}

export interface AddressCheck {
  level: 'ok' | 'warn' | 'error';
  message: string;
  info: ZcashAddressInfo | null;
}

/** Address kinds a wallet can show that can't be used here, by how they start. Each message says what to do instead. */
const UNUSABLE: readonly (readonly [start: RegExp, message: string])[] = [
  [/^(utest1|zutest1|tutest1|textest1|ztestsapling1|tm|t2)/, "That's a testnet address. Use a mainnet one that starts with u1."],
  [
    /^tu1/,
    'That address is public, so anyone could see the payment. (Noir Wallet calls it Quantum-Safe.) ' +
      'Use your shielded address, which starts with u1. In Noir Wallet: Receive, then ZEC, then Zcash Shield.',
  ],
  [/^zu1/, "That's a newer kind of shielded address, and the swap service can't pay it yet. Use one that starts with u1."],
];

/** Since the NU8 upgrade of December 2026, no new money can enter the Sapling pool (ZIP 219), so no swap can pay it. */
const SAPLING_CLOSED =
  "That's an older Sapling address. Since a Zcash upgrade in December 2026, it can't receive money from a swap. " +
  'Update your wallet, then use a new shielded address that starts with u1.';

/**
 * Checks an address a contributor pastes to receive ZEC (a refund, or unused ZEC from a payment).
 * Errors block the step; warnings explain a privacy cost and need the contributor's confirmation.
 *
 * Only a u1 address with an Orchard receiver passes. That's also the only shielded kind 1Click pays: the live test
 * in oneclick.live.test.ts asks it about each kind.
 */
export function checkReceiveAddress(input: string): AddressCheck {
  const s = input.trim();
  if (s === '') return { level: 'error', message: 'Paste a shielded Zcash address.', info: null };
  const unusable = UNUSABLE.find(([start]) => start.test(s));
  if (unusable) return { level: 'error', message: unusable[1], info: null };
  const info = inspectZcashAddress(s);
  if (!info) {
    return {
      level: 'error',
      message: "That isn't a valid Zcash address. Copy it again from your wallet: one wrong character changes it.",
      info: null,
    };
  }
  if (!info.shielded) {
    return {
      level: 'error',
      message: "That's a transparent address, so anything sent to it is public. Use a shielded address that starts with u1.",
      info,
    };
  }
  if (!info.receivers.includes('orchard')) return { level: 'error', message: SAPLING_CLOSED, info };
  if (info.transparent) {
    return {
      level: 'warn',
      message:
        'This address also has a transparent part. A swap service that can only pay transparently would pay that part, ' +
        'and the payment would be public. If your wallet can show a shielded-only address, use that instead.',
      info,
    };
  }
  return { level: 'ok', message: `Shielded address (${info.receivers.join(' + ')}). Use it for this payment only.`, info };
}
