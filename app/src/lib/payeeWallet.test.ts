import { type Hex, encodeAbiParameters } from 'viem';
import { bsc } from 'viem/chains';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signAndCreatePot } from './payeeWallet';

const PAYEE = '0x1111111111111111111111111111111111111111';
const FACTORY = '0x2222222222222222222222222222222222222222';
const POT = '0x3333333333333333333333333333333333333333';
const HASH = `0x${'ab'.repeat(32)}` as const;

/** A payee's wallet that signs, then does `send`; and a node that says whether the fund exists. */
function setup(send: () => Hex, exists: boolean) {
  vi.stubGlobal('window', {
    ethereum: {
      request: async ({ method }: { method: string }) => {
        if (method === 'eth_chainId') return '0x38';
        if (method === 'eth_signTypedData_v4') return `0x${'11'.repeat(65)}`;
        if (method === 'eth_sendTransaction') return send();
        throw new Error(`unexpected ${method}`);
      },
    },
  });
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const { id, method } = JSON.parse(String(init.body)) as { id: number; method: string };
    if (method !== 'eth_call') throw new Error(`unexpected ${method}`);
    return Response.json({ jsonrpc: '2.0', id, result: encodeAbiParameters([{ type: 'bool' }], [exists]) });
  });
  return signAndCreatePot({
    chain: bsc,
    rpcUrl: 'http://node.test',
    factory: FACTORY,
    payee: PAYEE,
    pot: POT,
    params: { payee: PAYEE, goal: 1n, deadline: 1n, salt: HASH, title: 'A fund', details: '' },
  });
}

describe('opening a fund', () => {
  afterEach(() => vi.unstubAllGlobals());
  const refuse = () => {
    throw new Error('execution reverted');
  };

  it('counts as done when someone else submitted the same signed terms first', async () => {
    expect(await setup(refuse, true)).toBeNull();
  });

  it('still fails when the fund doesn’t exist', async () => {
    await expect(setup(refuse, false)).rejects.toThrow(/reverted/);
  });
});
