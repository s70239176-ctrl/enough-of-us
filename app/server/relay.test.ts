import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ContractFunctionRevertedError, BaseError, encodeErrorResult } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import { potAbi } from '../src/lib/abi.generated';
import { encodeRelayRequest, sendRelay, type RelayRequest } from '../src/lib/relay';
import { revertMessage } from './chain';
import { toNodeHandler } from './node';
import { RelayRefusal, type RelayerChain, createRelayer } from './relay';

const POT = '0x1111111111111111111111111111111111111111';
const SLIP = '0x3333333333333333333333333333333333333333';
const DEPOSIT = '0x4444444444444444444444444444444444444444';
const HASH = `0x${'ab'.repeat(32)}` as const;
const USDT = 10n ** 18n;

const refund: RelayRequest = {
  action: 'refund',
  pot: POT,
  slip: SLIP,
  to: DEPOSIT,
  amount: 5n * USDT,
  expiry: 1_766_090_000n,
  signature: `0x${'11'.repeat(65)}`,
  depositAddress: DEPOSIT,
};

function setup(overrides: Partial<RelayerChain> = {}) {
  const fake = {
    isPot: vi.fn(async () => true),
    waiting: vi.fn(async () => 5n * USDT),
    simulate: vi.fn(async () => {}),
    send: vi.fn(async () => HASH),
    wait: vi.fn(async () => 'success' as const),
    health: vi.fn(async () => ({ chainId: 56, relayer: SLIP, balanceWei: 123n }) as const),
  };
  const chain = { ...fake, ...overrides } as typeof fake;
  const reportDeposit = vi.fn(async () => {});
  const lines: string[] = [];
  const handle = createRelayer({ chain, reportDeposit, minAmount: USDT, log: (l) => lines.push(l) });
  const post = async (request: RelayRequest | string) => {
    const body = typeof request === 'string' ? request : encodeRelayRequest(request);
    const response = await handle(new Request('http://relayer.test/api/relay', { method: 'POST', body }));
    return { status: response.status, body: (await response.json()) as { ok: boolean; hash?: string; error?: string } };
  };
  return { chain, reportDeposit, lines, handle, post };
}

describe('relayer', () => {
  it.each<RelayRequest>([{ action: 'sweep', pot: POT, slip: SLIP }, { action: 'release', pot: POT }, refund])(
    'simulates, then sends: $action',
    async (request) => {
      const { chain, post } = setup();
      expect(await post(request)).toEqual({ status: 200, body: { ok: true, hash: HASH } });
      expect(chain.simulate.mock.invocationCallOrder[0]!).toBeLessThan(chain.send.mock.invocationCallOrder[0]!);
    },
  );

  it('sends nothing when the simulation fails, and passes on the reason', async () => {
    const { chain, post } = setup({
      simulate: async () => {
        throw new RelayRefusal('This pot has already been paid out.');
      },
    });
    expect(await post({ action: 'release', pot: POT })).toEqual({
      status: 409,
      body: { ok: false, error: 'This pot has already been paid out.' },
    });
    expect(chain.send).not.toHaveBeenCalled();
  });

  it('only serves pots made by our factory', async () => {
    const { chain, post } = setup({ isPot: async () => false });
    expect((await post({ action: 'release', pot: POT })).status).toBe(404);
    expect(chain.send).not.toHaveBeenCalled();
  });

  it.each([
    [0n, /Nothing is waiting/],
    [USDT - 1n, /too small/],
  ])('refuses a sweep of %s', async (waiting, reason) => {
    const { chain, post } = setup({ waiting: async () => waiting });
    const result = await post({ action: 'sweep', pot: POT, slip: SLIP });
    expect(result.status).toBe(409);
    expect(result.body.error).toMatch(reason);
    expect(chain.send).not.toHaveBeenCalled();
  });

  it('refuses a refund too small to be worth its gas, before touching the chain', async () => {
    const { chain, post } = setup();
    const result = await post({ ...refund, amount: USDT - 1n });
    expect(result.status).toBe(409);
    expect(result.body.error).toMatch(/too small/);
    expect(chain.simulate).not.toHaveBeenCalled();
    expect(chain.send).not.toHaveBeenCalled();
  });

  it('reports a refund deposit to the swap service, and only after the refund succeeded', async () => {
    const good = setup();
    await good.post(refund);
    expect(good.reportDeposit).toHaveBeenCalledWith({ txHash: HASH, depositAddress: DEPOSIT });

    const reverted = setup({ wait: async () => 'reverted' });
    expect((await reverted.post(refund)).status).toBe(409);
    expect(reverted.reportDeposit).not.toHaveBeenCalled();
  });

  it('still succeeds when the swap service cannot be told', async () => {
    const { reportDeposit, post } = setup();
    reportDeposit.mockRejectedValueOnce(new Error('down'));
    expect((await post(refund)).body).toEqual({ ok: true, hash: HASH });
  });

  it('rejects malformed, oversized and unknown requests', async () => {
    const { chain, post, handle } = setup();
    expect((await post('not json')).status).toBe(400);
    expect((await post('{"action":"drain"}')).status).toBe(400);
    expect((await post(JSON.stringify({ action: 'release', pot: POT, note: 'x'.repeat(5000) }))).status).toBe(413);
    expect((await handle(new Request('http://relayer.test/api/relay', { method: 'PUT', body: 'x' }))).status).toBe(405);
    expect(chain.isPot).not.toHaveBeenCalled();
  });

  it('never leaks an internal error to the page or the log', async () => {
    const { lines, post } = setup({
      send: async () => {
        throw new Error('https://rpc.example/secret-key rejected');
      },
    });
    const result = await post({ action: 'release', pot: POT });
    expect(result.status).toBe(502);
    expect(JSON.stringify(result.body) + lines.join()).not.toMatch(/secret-key/);
  });

  it('answers GET with its public address and gas balance', async () => {
    const response = await setup().handle(new Request('http://relayer.test/api/relay'));
    expect(await response.json()).toEqual({ ok: true, chainId: 56, relayer: SLIP, balanceWei: '123' });
  });

  it('works over real HTTP with the browser’s own client', async () => {
    const { handle } = setup();
    const server = createServer(toNodeHandler(handle));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      expect(await sendRelay(`http://127.0.0.1:${port}/api`, refund)).toBe(HASH);
    } finally {
      server.close();
    }
  });
});

describe('revertMessage', () => {
  const reverted = (data: `0x${string}`) =>
    new BaseError('call failed', { cause: new ContractFunctionRevertedError({ abi: potAbi, data, functionName: 'refund' }) });

  it('has a sentence for every error a relayed call can hit', () => {
    for (const errorName of [
      'NothingToSweep',
      'AlreadyReleased',
      'GoalNotMet',
      'SignatureExpired',
      'InvalidSignature',
      'NothingToRefund',
    ] as const) {
      expect(revertMessage(reverted(encodeErrorResult({ abi: potAbi, errorName })))).not.toMatch(/The fund refused this/);
    }
    expect(revertMessage(reverted(encodeErrorResult({ abi: potAbi, errorName: 'AmountExceedsRefundable', args: [1n] })))).toMatch(/more than the slip is owed/);
  });

  it('does not mistake a network failure for a contract refusal', () => {
    expect(revertMessage(new Error('fetch failed'))).toBeNull();
    // viem wraps a node's own failure in the same error class, but with no revert data.
    const nodeFailed = new ContractFunctionRevertedError({ abi: potAbi, functionName: 'sweep', message: 'missing trie node' });
    expect(revertMessage(new BaseError('call failed', { cause: nodeFailed }))).toBeNull();
  });
});
