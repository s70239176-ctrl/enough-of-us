/** The relayer's view of BNB Chain, through viem. */
import {
  type Address,
  BaseError,
  type Chain,
  ContractFunctionRevertedError,
  type Hex,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  fallback,
  http,
} from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { potAbi, potFactoryAbi } from '../src/lib/abi.generated';
import type { RelayRequest } from '../src/lib/relay';
import { RelayRefusal, type RelayerChain } from './relay';

/** Far above any real call (a first sweep, the largest, uses about 230k). */
const MAX_GAS = 700_000n;
const RECEIPT_TIMEOUT_MS = 30_000;

/** What each contract error means to the person who pressed the button. */
const REVERTS: Record<string, string> = {
  NothingToSweep: 'Nothing is waiting for this slip. It may already be in the fund.',
  AlreadyReleased: 'This fund has already been paid out.',
  GoalNotMet: 'The goal has not been met, so the fund cannot be paid out.',
  SignatureExpired: 'The refund signature has expired. Start the refund again.',
  InvalidSignature: 'The slip’s signature does not match this refund. Start the refund again.',
  NothingToRefund: 'There is nothing to refund for this slip right now.',
  AmountExceedsRefundable: 'This refund asks for more than the slip is owed. Start the refund again.',
};

export function callFor(request: RelayRequest) {
  switch (request.action) {
    case 'sweep':
      return { functionName: 'sweep', args: [request.slip] } as const;
    case 'release':
      return { functionName: 'release', args: [] } as const;
    case 'refund':
      return {
        functionName: 'refund',
        args: [request.slip, request.to, request.amount, request.expiry, request.signature],
      } as const;
  }
}

export function revertMessage(error: unknown): string | null {
  if (!(error instanceof BaseError)) return null;
  const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
  // Without revert data the node failed, not the contract (viem reports both as a revert).
  if (!(revert instanceof ContractFunctionRevertedError) || !revert.data) return null;
  return REVERTS[revert.data.errorName] ?? 'The fund refused this. Check it again and retry.';
}

const isNonceClash = (error: unknown) =>
  error instanceof BaseError && /nonce too low|already known|replacement transaction underpriced/i.test(`${error.message} ${error.details}`);

export function createRelayerChain(config: {
  chain: Chain;
  rpcUrls: readonly string[];
  account: PrivateKeyAccount;
  factory: Address;
  token: Address;
  /** Refuse to pay more than this per gas, so a price spike can't empty the relayer. */
  maxGasPriceWei: bigint;
}): RelayerChain {
  const transport = fallback(config.rpcUrls.map((url) => http(url, { timeout: 10_000, retryCount: 1 })));
  const client = createPublicClient({ chain: config.chain, transport });
  const wallet = createWalletClient({ chain: config.chain, transport, account: config.account });
  const account = config.account;

  // Sends are serialized so two requests handled by one instance never pick the same nonce.
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  };

  async function sendOnce(request: RelayRequest): Promise<Hex> {
    const to = request.pot;
    const data = encodeFunctionData({ abi: potAbi, ...callFor(request) });
    const [gasEstimate, gasPrice, nonce] = await Promise.all([
      client.estimateGas({ account, to, data }),
      client.getGasPrice(),
      client.getTransactionCount({ address: account.address, blockTag: 'pending' }),
    ]);
    const gas = (gasEstimate * 12n) / 10n;
    if (gas > MAX_GAS) throw new RelayRefusal('This would cost far more gas than expected, so it was not sent.');
    if (gasPrice > config.maxGasPriceWei) throw new RelayRefusal('BNB Chain fees are unusually high right now. Try again later.');
    return wallet.sendTransaction({ to, data, gas, gasPrice, nonce, type: 'legacy' });
  }

  return {
    isPot: (pot) => client.readContract({ address: config.factory, abi: potFactoryAbi, functionName: 'isPot', args: [pot] }),
    async waiting(pot, slip) {
      const forwarder = await client.readContract({ address: pot, abi: potAbi, functionName: 'forwarderOf', args: [slip] });
      return client.readContract({ address: config.token, abi: erc20Abi, functionName: 'balanceOf', args: [forwarder] });
    },
    async simulate(request) {
      try {
        await client.simulateContract({ account, address: request.pot, abi: potAbi, ...callFor(request) });
      } catch (error) {
        const message = revertMessage(error);
        if (message) throw new RelayRefusal(message);
        throw error;
      }
    },
    send: (request) =>
      inOrder(async () => {
        try {
          return await sendOnce(request);
        } catch (error) {
          if (!isNonceClash(error)) throw error;
          return sendOnce(request);
        }
      }),
    async wait(hash) {
      try {
        const receipt = await client.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });
        return receipt.status;
      } catch {
        return 'pending';
      }
    },
    async health() {
      return {
        chainId: await client.getChainId(),
        relayer: account.address,
        balanceWei: await client.getBalance({ address: account.address }),
      };
    },
  };
}
