/**
 * The relayer protocol, shared by the browser (src/backend/chain.ts) and the relayer (server/relay.ts).
 *
 * The relayer pays BNB gas so contributors never need any. It can only submit the three actions below, each of
 * which the contracts already allow anyone to call, and each is simulated before it is sent. A refund carries the
 * slip's signature over the exact destination and amount, so the relayer cannot change where money goes.
 */
import { type Address, type Hex, getAddress, isAddress, isHex } from 'viem';
import { MIN_RELAYER_BALANCE_WEI } from './constants';

export type RelayRequest =
  | { action: 'sweep'; pot: Address; slip: Address }
  | { action: 'release'; pot: Address }
  | {
      action: 'refund';
      pot: Address;
      slip: Address;
      to: Address;
      amount: bigint;
      expiry: bigint;
      signature: Hex;
      /** Set when `to` is a 1Click deposit address (then equal to `to`): the relayer reports the deposit to 1Click. */
      depositAddress?: Address;
    };

export type RelayResponse = { ok: true; hash: Hex } | { ok: false; error: string };

export class RelayInputError extends Error {
  override name = 'RelayInputError';
}

const MAX_UINT256 = 2n ** 256n - 1n;

function address(value: unknown, field: string): Address {
  if (typeof value !== 'string' || !isAddress(value, { strict: false })) throw new RelayInputError(`${field} must be an address`);
  return getAddress(value);
}

function uint(value: unknown, field: string): bigint {
  if (typeof value !== 'string' || !/^\d{1,78}$/.test(value)) throw new RelayInputError(`${field} must be a decimal string`);
  const n = BigInt(value);
  if (n > MAX_UINT256) throw new RelayInputError(`${field} is too large`);
  return n;
}

/** Strictly parses a request body. Unknown fields are rejected, so the relayer only ever sees these shapes. */
export function parseRelayRequest(body: unknown): RelayRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RelayInputError('Expected a JSON object');
  const b = body as Record<string, unknown>;
  const allowed: Record<string, readonly string[]> = {
    sweep: ['action', 'pot', 'slip'],
    release: ['action', 'pot'],
    refund: ['action', 'pot', 'slip', 'to', 'amount', 'expiry', 'signature', 'depositAddress'],
  };
  const isAction = (value: unknown): value is RelayRequest['action'] => typeof value === 'string' && value in allowed;
  const action = b.action;
  if (!isAction(action)) throw new RelayInputError('Unknown action');
  for (const key of Object.keys(b)) {
    if (!allowed[action]!.includes(key)) throw new RelayInputError(`Unexpected field: ${key}`);
  }
  const pot = address(b.pot, 'pot');
  if (action === 'release') return { action, pot };
  const slip = address(b.slip, 'slip');
  if (action === 'sweep') return { action, pot, slip };

  if (typeof b.signature !== 'string' || !isHex(b.signature) || b.signature.length !== 132) {
    throw new RelayInputError('signature must be 65 bytes of hex');
  }
  const to = address(b.to, 'to');
  const depositAddress = b.depositAddress === undefined ? undefined : address(b.depositAddress, 'depositAddress');
  if (depositAddress && depositAddress !== to) throw new RelayInputError('depositAddress must be the refund destination');
  return {
    action,
    pot,
    slip,
    to,
    amount: uint(b.amount, 'amount'),
    expiry: uint(b.expiry, 'expiry'),
    signature: b.signature,
    ...(depositAddress ? { depositAddress } : {}),
  };
}

/** The JSON body for a request (bigints as decimal strings). */
export function encodeRelayRequest(request: RelayRequest): string {
  return JSON.stringify(request, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
}

/** Sends a request to the relayer and returns the transaction hash, or throws with the relayer's explanation. */
export async function sendRelay(relayerUrl: string, request: RelayRequest, fetchImpl: typeof fetch = fetch): Promise<Hex> {
  let response: Response;
  try {
    response = await fetchImpl(`${relayerUrl.replace(/\/$/, '')}/relay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: encodeRelayRequest(request),
    });
  } catch {
    throw new Error('Could not reach the relayer. Your money is safe in the fund; try again in a moment.');
  }
  let result: RelayResponse;
  try {
    result = (await response.json()) as RelayResponse;
  } catch {
    throw new Error(`The relayer answered with an error (${response.status}).`);
  }
  if (!result.ok) throw new Error(result.error);
  return result.hash;
}

/**
 * Throws unless the relayer can carry a contribution the rest of the way. Asked before anyone pays: a payment it
 * couldn't move would sit beside the fund instead of in it, and might miss the deadline.
 */
export async function assertRelayerReady(baseUrl: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const health = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/relay`)
    .then((response) => response.json() as Promise<{ ok?: boolean; balanceWei?: string }>)
    .catch(() => null);
  if (!health?.ok || BigInt(health.balanceWei ?? 0) < MIN_RELAYER_BALANCE_WEI) {
    throw new Error('We can’t move payments into funds right now, so we’re not taking any. You haven’t been charged. Try again later.');
  }
}
