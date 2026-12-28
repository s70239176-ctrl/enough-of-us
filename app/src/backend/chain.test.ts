import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Hex, encodeAbiParameters, encodeErrorResult } from 'viem';
import { potAbi } from '../lib/abi.generated';
import { bnbChain } from '../lib/chains';
import { checkReceiveAddress } from '../lib/zcash';
import { ESTIMATE_FORWARDER, ESTIMATE_ZADDR, createChainBackend } from './chain';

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
