import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Hex, encodeAbiParameters, encodeErrorResult } from 'viem';
import { potAbi } from '../lib/abi.generated';
import { bnbChain } from '../lib/chains';
import { checkReceiveAddress } from '../lib/zcash';
import { ESTIMATE_FORWARDER, ESTIMATE_ZADDR, createChainBackend } from './chain';
import { NotOurFundError } from './types';

describe('estimate placeholders', () => {
  it('use a valid shielded-only address, so estimates never need the contributor’s own', () => {
    expect(checkReceiveAddress(ESTIMATE_ZADDR).level).toBe('ok');
    expect(ESTIMATE_FORWARDER).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });
});

describe('asking the contract without sending anything', () => {
  afterEach(() => vi.unstubAllGlobals());

  const POT = '0xeFf456dc27FA93cb0dA7f120482BD42B04f6B77b';
  const methods: string[] = [];

  /** An RPC endpoint that gives every call the same answer. */
  function ask(answer: { result: Hex } | { error: { code: number; message: string; data?: Hex } } | Error) {
    methods.length = 0;
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      if (answer instanceof Error) throw answer;
      const { id, method } = JSON.parse(init.body) as { id: number; method: string };
      methods.push(method);
      return new Response(JSON.stringify({ jsonrpc: '2.0', id, ...answer }), { headers: { 'content-type': 'application/json' } });
    });
    const backend = createChainBackend({ mode: 'live', chain: bnbChain, rpcUrls: ['https://rpc.test'], relayerUrl: '/api', deployment: null });
    return backend.tryCall({ kind: 'release', pot: POT }, ESTIMATE_FORWARDER);
  }

  it('reads the contract’s own error, with a call and never a transaction', async () => {
    const data = encodeErrorResult({ abi: potAbi, errorName: 'GoalNotMet' });
    expect(await ask({ error: { code: 3, message: 'execution reverted', data } })).toEqual({ accepted: false, error: 'GoalNotMet' });
    expect(new Set(methods)).toEqual(new Set(['eth_call']));
  });

  it('says so when the contract would accept', async () => {
    expect(await ask({ result: encodeAbiParameters([{ type: 'uint256' }], [15n]) })).toEqual({ accepted: true });
  });

  it.each([
    ['an unreachable network', new TypeError('Failed to fetch')],
    ['an endpoint’s own failure', { error: { code: -32603, message: 'Internal error' } }],
    ['a refusal with its reason stripped', { error: { code: -32000, message: 'execution reverted' } }],
    ['an address with no contract', { result: '0x' as Hex }],
  ])('throws on %s instead of calling it a refusal', async (_, answer) => {
    await expect(ask(answer)).rejects.toThrow();
  });
});

describe('a link to a fund our factory didn’t make', () => {
  afterEach(() => vi.unstubAllGlobals());

  const LOOKALIKE = '0xeFf456dc27FA93cb0dA7f120482BD42B04f6B77b';
  const at = (n: string) => `0x${n.repeat(40)}` as const;
  const deployment = { chainId: 56, factory: at('1'), potImplementation: at('2'), forwarderImplementation: at('3'), token: at('4'), deployBlock: 1, deployTx: `0x${'5'.repeat(64)}` as const, deployedAt: '2026-12-28T00:00:00.000Z', pots: [], evidence: [] };

  /** Every contract call is answered `false`, whatever was asked. The swap service would hand out a payment address. */
  function visit() {
    const called: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      const body = init?.body ? (JSON.parse(init.body) as { id: number; params?: [{ to?: string }] }) : { id: 0 };
      called.push(body.params?.[0]?.to ?? url);
      if (url === '/api/relay') return Response.json({ ok: true, balanceWei: '1000000000000000000' });
      return Response.json({ jsonrpc: '2.0', id: body.id, result: encodeAbiParameters([{ type: 'bool' }], [false]) });
    });
    return { called, backend: createChainBackend({ mode: 'live', chain: bnbChain, rpcUrls: ['https://rpc.test'], relayerUrl: '/api', deployment }) };
  }

  it('is refused on the factory’s word, without reading what the look-alike says about itself', async () => {
    const { called, backend } = visit();
    await expect(backend.pot(LOOKALIKE)).rejects.toThrow(NotOurFundError);
    expect(called).toEqual([deployment.factory]);
  });

  it('never gets a payment address', async () => {
    const { called, backend } = visit();
    const quote = backend.quoteContribution({ pot: LOOKALIKE, slip: at('6'), tierUsd: 5, refundTo: ESTIMATE_ZADDR });
    await expect(quote).rejects.toThrow(NotOurFundError);
    expect(called.filter((c) => c.includes('chaindefuser'))).toEqual([]);
  });
});
