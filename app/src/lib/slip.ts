/**
 * Return slips.
 *
 * A slip is a one-time key made in the contributor's browser. The pot credits money to the slip's address and only
 * the slip's signature can send that money back, so the slip is the contributor's whole claim to a refund and the
 * only link between them and their contribution. It never leaves the browser except when the contributor copies or
 * downloads it.
 *
 * Text form: `EOU1.<base64url JSON>.<checksum>`. The checksum catches a mistyped or truncated slip before it can
 * silently become a different key.
 */
import { type Address, type Hex, getAddress, isAddress, isHex, keccak256, toBytes } from 'viem';
import { generatePrivateKey, privateKeyToAddress } from 'viem/accounts';
import type { SwapStatus } from './oneclick';

export interface Slip {
  version: 1;
  chainId: number;
  pot: Address;
  /** The slip's private key. Whoever holds it controls the refund. */
  key: Hex;
  tierUsd: number;
  /** Unix seconds. */
  createdAt: number;
}

export class SlipError extends Error {
  override name = 'SlipError';
}

const PREFIX = 'EOU1';

export function newSlip(input: { chainId: number; pot: Address; tierUsd: number; now: number }): Slip {
  return {
    version: 1,
    chainId: input.chainId,
    pot: getAddress(input.pot),
    key: generatePrivateKey(),
    tierUsd: input.tierUsd,
    createdAt: Math.floor(input.now),
  };
}

export const slipAddress = (slip: Pick<Slip, 'key'>): Address => privateKeyToAddress(slip.key);

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new SlipError('This return slip has characters that do not belong in it.');
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

const checksumOf = (payload: string): string => keccak256(toBytes(`${PREFIX}.${payload}`)).slice(2, 10);

export function encodeSlip(slip: Slip): string {
  const payload = toBase64Url(
    JSON.stringify({ c: slip.chainId, p: slip.pot, k: slip.key, t: slip.tierUsd, a: slip.createdAt }),
  );
  return `${PREFIX}.${payload}.${checksumOf(payload)}`;
}

/** Parses a slip the contributor pasted or loaded from a file. Throws SlipError with a message for the contributor. */
export function decodeSlip(text: string): Slip {
  const trimmed = text.replace(/\s+/g, '');
  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) {
    throw new SlipError("That doesn't look like a return slip. A slip starts with EOU1.");
  }
  const [, payload, check] = parts as [string, string, string];
  if (checksumOf(payload) !== check) {
    throw new SlipError('This return slip is incomplete or has a typo. Copy the whole slip again, or load the saved file.');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(fromBase64Url(payload));
  } catch {
    throw new SlipError('This return slip is damaged and cannot be read.');
  }
  const r = raw as Record<string, unknown>;
  if (
    typeof r.c !== 'number' ||
    !Number.isSafeInteger(r.c) ||
    typeof r.p !== 'string' ||
    !isAddress(r.p) ||
    typeof r.k !== 'string' ||
    !isHex(r.k) ||
    r.k.length !== 66 ||
    typeof r.t !== 'number' ||
    typeof r.a !== 'number'
  ) {
    throw new SlipError('This return slip is missing information and cannot be used.');
  }
  return { version: 1, chainId: r.c, pot: getAddress(r.p), key: r.k as Hex, tierUsd: r.t, createdAt: r.a };
}

/** A file the contributor can keep. Plain text, so it opens anywhere. */
export function slipFile(slip: Slip, potTitle: string): { name: string; text: string } {
  const date = new Date(slip.createdAt * 1000).toISOString().slice(0, 10);
  return {
    name: `return-slip-${date}-${slipAddress(slip).slice(2, 8).toLowerCase()}.txt`,
    text: [
      'ENOUGH OF US: RETURN SLIP',
      '',
      `Fund: ${potTitle}`,
      `Contribution: $${slip.tierUsd}`,
      '',
      'If the goal is missed, this slip gets your money back. Without it, nobody can refund you,',
      'and anyone who has it can claim your refund. Keep it private and keep a copy.',
      '',
      encodeSlip(slip),
      '',
    ].join('\n'),
  };
}

// ------------------------------------------------------------------------------------------------ local records

/** A 1Click quote, kept whole: 1Click asks clients to keep it to resolve any dispute. */
export interface StoredQuote {
  depositAddress: string;
  amountIn: string;
  amountInFormatted: string;
  amountOut: string;
  amountOutFormatted: string;
  deadline: string;
  timeEstimate: number;
  correlationId: string;
  signature: string;
  /** The address 1Click returns origin funds to (unused ZEC on the way in, USDT on the way out). */
  refundTo: string;
  /** Where the swap delivers. */
  recipient: string;
}

export interface SlipRecord {
  slip: Slip;
  /** The contributor confirmed they kept a copy. */
  backedUp: boolean;
  /** The swap that brings the contribution in. */
  forward?: StoredQuote & { zcashTxid?: string; status?: SwapStatus };
  /** The latest refund attempt. */
  refund?: StoredQuote & { expiry: number; txHash?: Hex; status?: SwapStatus };
  /** Swaps a later try replaced. A failed one is exactly the one a dispute would be about. */
  earlier?: StoredQuote[];
  /** Swept into the pot (transaction hash). */
  sweptTx?: Hex;
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Slips kept in this browser. Keyed by slip address; nothing here is ever sent to a server. */
export class SlipStore {
  constructor(
    private readonly storage: KeyValueStorage,
    private readonly storageKey = 'enough-of-us.slips.v1',
  ) {}

  list(): SlipRecord[] {
    const raw = this.storage.getItem(this.storageKey);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as SlipRecord[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  get(address: Address): SlipRecord | undefined {
    return this.list().find((r) => slipAddress(r.slip) === getAddress(address));
  }

  forPot(pot: Address, chainId: number): SlipRecord[] {
    const target = getAddress(pot);
    return this.list().filter((r) => r.slip.pot === target && r.slip.chainId === chainId);
  }

  save(record: SlipRecord): void {
    const address = slipAddress(record.slip);
    const others = this.list().filter((r) => slipAddress(r.slip) !== address);
    this.storage.setItem(this.storageKey, JSON.stringify([...others, record]));
  }

  update(address: Address, change: (record: SlipRecord) => SlipRecord): SlipRecord {
    const current = this.get(address);
    if (!current) throw new SlipError('That slip is not saved in this browser.');
    const next = change(current);
    this.save(next);
    return next;
  }

  /** Saves the quote for a new swap, in or out, and keeps the one it replaces. */
  startSwap<D extends 'forward' | 'refund'>(address: Address, direction: D, swap: NonNullable<SlipRecord[D]>): SlipRecord {
    return this.update(address, (r) => {
      const replaced = r[direction];
      return { ...r, ...(replaced ? { earlier: [...(r.earlier ?? []), replaced] } : {}), [direction]: swap };
    });
  }

  forget(address: Address): void {
    const target = getAddress(address);
    const remaining = this.list().filter((r) => slipAddress(r.slip) !== target);
    if (remaining.length === 0) this.storage.removeItem(this.storageKey);
    else this.storage.setItem(this.storageKey, JSON.stringify(remaining));
  }
}

/** An in-memory KeyValueStorage, for tests and for browsers that block localStorage. */
export class MemoryStorage implements KeyValueStorage {
  private readonly map = new Map<string, string>();
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
}
