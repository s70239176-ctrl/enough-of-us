/**
 * The relayer: pays BNB gas for the three actions anyone may already call on a pot (sweep, release, refund), so
 * contributors never need BNB or a BNB Chain wallet.
 *
 * What it cannot do: choose where money goes (the contracts fix the payee, and a refund carries the slip's own
 * signature over the exact destination and amount), touch anything but pots made by our factory, or send a
 * transaction that would fail (every request is simulated first). If it is down, anyone can call the pot directly.
 */
import type { Hex } from 'viem';
import { type RelayRequest, type RelayResponse, RelayInputError, parseRelayRequest } from '../src/lib/relay';

/** The chain as the relayer needs it; server/chain.ts implements it with viem, the unit tests with a fake. */
export interface RelayerChain {
  isPot(pot: Hex): Promise<boolean>;
  /** USDT waiting at the slip's forwarder. */
  waiting(pot: Hex, slip: Hex): Promise<bigint>;
  /** Throws RelayRefusal, with a sentence for the contributor, if the contract would revert. */
  simulate(request: RelayRequest): Promise<void>;
  send(request: RelayRequest): Promise<Hex>;
  /** 'pending' when the transaction was sent but not mined within the wait. */
  wait(hash: Hex): Promise<'success' | 'reverted' | 'pending'>;
  health(): Promise<{ chainId: number; relayer: Hex; balanceWei: bigint }>;
}

export interface RelayerOptions {
  chain: RelayerChain;
  /** Tells 1Click about a refund deposit so the swap starts sooner. Best effort: the swap starts without it too. */
  reportDeposit?: (input: { txHash: Hex; depositAddress: string }) => Promise<void>;
  /** Sweeps and refunds below this are refused, so dust can't be used to spend the relayer's gas. */
  minAmount: bigint;
  log?: (line: string) => void;
}

/** A request the relayer understood and will not send; the message is shown to the contributor. */
export class RelayRefusal extends Error {
  override name = 'RelayRefusal';
}

const MAX_BODY_BYTES = 4096;
const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  // Open on purpose: every action is already callable by anyone on-chain, so an origin check would protect nothing.
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
};

const json = (status: number, body: RelayResponse | Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: HEADERS });
const refuse = (status: number, error: string) => json(status, { ok: false, error } satisfies RelayResponse);

export function createRelayer({ chain, reportDeposit, minAmount, log = () => {} }: RelayerOptions) {
  async function relay(request: Request): Promise<Response> {
    const text = await request.text();
    if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return refuse(413, 'The request is too large.');
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return refuse(400, 'Expected a JSON body.');
    }

    const action = parseRelayRequest(body);
    // A slip may take its money back in parts, so without this one dollar could buy any number of tiny refunds.
    if (action.action === 'refund' && action.amount < minAmount) return refuse(409, 'The refund is too small to be worth sending.');
    if (!(await chain.isPot(action.pot))) return refuse(404, 'That address is not one of our funds.');
    if (action.action === 'sweep') {
      const waiting = await chain.waiting(action.pot, action.slip);
      if (waiting === 0n) return refuse(409, 'Nothing is waiting for this slip. It may already be in the fund.');
      if (waiting < minAmount) return refuse(409, 'The amount waiting is too small to be worth moving.');
    }

    await chain.simulate(action);
    const hash = await chain.send(action);
    const outcome = await chain.wait(hash);
    log(`${action.action} ${outcome} ${hash}`);
    if (outcome === 'reverted') return refuse(409, 'The fund changed while this was being sent. Check again and retry.');
    if (action.action === 'refund' && action.depositAddress && reportDeposit) {
      await reportDeposit({ txHash: hash, depositAddress: action.depositAddress }).catch(() => log('deposit report failed'));
    }
    return json(200, { ok: true, hash } satisfies RelayResponse);
  }

  return async function handle(request: Request): Promise<Response> {
    try {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS });
      if (request.method === 'GET') {
        const { chainId, relayer, balanceWei } = await chain.health();
        return json(200, { ok: true, chainId, relayer, balanceWei: balanceWei.toString() });
      }
      if (request.method !== 'POST') return refuse(405, 'Use POST.');
      return await relay(request);
    } catch (error) {
      if (error instanceof RelayInputError) return refuse(400, error.message);
      if (error instanceof RelayRefusal) return refuse(409, error.message);
      // Only the error's type is logged: messages from RPC libraries can quote request bodies.
      log(`failed ${error instanceof Error ? error.name : 'unknown'}`);
      return refuse(502, 'The relayer could not send this right now. Your money is safe in the fund; try again in a moment.');
    }
  };
}
