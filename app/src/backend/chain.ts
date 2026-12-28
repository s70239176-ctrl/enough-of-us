/**
 * Live (BNB Chain mainnet) and local (Anvil + mock 1Click) backend. Reads go straight to the chain; writes go
 * through the relayer, which pays the gas; swaps go straight from the browser to 1Click.
 */
import {
  type Address,
  BaseError,
  type Chain,
  ContractFunctionRevertedError,
  type Hex,
  createPublicClient,
  erc20Abi,
  fallback,
  getAddress,
  http,
} from 'viem';
import { potAbi, potFactoryAbi } from '../lib/abi.generated';
import { createPotTypedData, forwarderOf, predictPot, type PotParams } from '../lib/eip712';
import { OneClickClient, contributionQuoteRequest, refundQuoteRequest, type QuoteResponse } from '../lib/oneclick';
import { readLedger, readPot, readSlipPosition } from '../lib/pot';
import { type RelayRequest, assertRelayerReady, sendRelay } from '../lib/relay';
import { SAMPLE_SHIELDED_ADDRESSES } from '../lib/sampleAddresses';
import type { Deployment } from '../deployments';
import { type Backend, type Estimate, type Mode, NotOurFundError, type SwapQuote, type TrialCall } from './types';

/** Fixed, valid placeholders for price estimates before the contributor has chosen anything: no user data leaves. */
export const ESTIMATE_FORWARDER: Address = '0x6A31Cb5CA3e31B5C080E6e0c4efE9Ab134f39917';
/** A ZIP-316 test-vector address (orchard + sapling), derived from a test seed; nobody's funds. */
export const ESTIMATE_ZADDR = SAMPLE_SHIELDED_ADDRESSES.contribution;

export interface ChainBackendConfig {
  mode: Extract<Mode, 'live' | 'local'>;
  chain: Chain;
  rpcUrls: readonly string[];
  relayerUrl: string;
  oneClickUrl?: string;
  explorerUrl?: string;
  deployment: Deployment | null;
}

function toSwapQuote(response: QuoteResponse): SwapQuote {
  const q = response.quote;
  if (!q.depositAddress || !q.deadline) throw new Error('The swap service did not return a deposit address.');
  return {
    depositAddress: q.depositAddress,
    amountIn: BigInt(q.amountIn),
    amountInFormatted: q.amountInFormatted,
    ...(q.amountInUsd ? { amountInUsd: q.amountInUsd } : {}),
    amountOut: BigInt(q.amountOut),
    amountOutFormatted: q.amountOutFormatted,
    ...(q.amountOutUsd ? { amountOutUsd: q.amountOutUsd } : {}),
    deadline: q.deadline,
    timeEstimate: q.timeEstimate,
    correlationId: response.correlationId,
    signature: response.signature,
    refundTo: response.quoteRequest.refundTo,
    recipient: response.quoteRequest.recipient,
  };
}

export function createChainBackend(config: ChainBackendConfig): Backend {
  const client = createPublicClient({
    chain: config.chain,
    transport: fallback(config.rpcUrls.map((url) => http(url, { timeout: 15_000, retryCount: 1 }))),
  });
  const oneClick = new OneClickClient(config.oneClickUrl ? { baseUrl: config.oneClickUrl } : {});
  const d = config.deployment;
  const now = () => Math.floor(Date.now() / 1000);
  const explorer = config.explorerUrl?.replace(/\/$/, '');

  /** Relays a request, then confirms it on-chain ourselves, so what the page reads next includes it. */
  const relayAndConfirm = async (request: RelayRequest): Promise<Hex> => {
    const hash = await sendRelay(config.relayerUrl, request);
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 60_000 });
    if (receipt.status !== 'success') throw new Error('The transaction failed on-chain. Check the fund again and retry.');
    return hash;
  };

  /** eth_call: the contract runs the whole call against the chain's current state, and the result is thrown away. */
  const simulate = (call: TrialCall, account: Address): Promise<unknown> => {
    switch (call.kind) {
      case 'release':
        return client.simulateContract({ account, address: call.pot, abi: potAbi, functionName: 'release' });
      case 'initialize': {
        const { token, payee, goal, deadline, title, details } = call.terms;
        return client.simulateContract({
          account,
          address: call.pot,
          abi: potAbi,
          functionName: 'initialize',
          args: [token, payee, goal, BigInt(deadline), title, details],
        });
      }
      case 'refund':
        return client.simulateContract({
          account,
          address: call.pot,
          abi: potAbi,
          functionName: 'refund',
          args: [call.slip, call.to, call.amount, call.expiry, call.signature],
        });
      case 'createPot':
        return client.simulateContract({
          account,
          address: requireDeployment().factory,
          abi: potFactoryAbi,
          functionName: 'createPot',
          args: [call.params, call.signature],
        });
    }
  };

  const requireDeployment = (): Deployment => {
    if (!d) throw new Error('The contracts are not deployed on this network yet.');
    return d;
  };

  /** Funds our factory has confirmed. It never forgets one, so each is asked about once. */
  const confirmed = new Set<Address>();

  /**
   * Throws unless our factory made this fund. Anyone can deploy a contract that answers like one of ours, link to it
   * on this site, and collect what people pay, because a one-time address belongs to whichever contract it was made for.
   */
  const assertOurs = async (pot: Address): Promise<void> => {
    if (confirmed.has(getAddress(pot))) return;
    const ours = await client.readContract({ address: requireDeployment().factory, abi: potFactoryAbi, functionName: 'isPot', args: [pot] });
    if (!ours) throw new NotOurFundError();
    confirmed.add(getAddress(pot));
  };

  return {
    mode: config.mode,
    chainId: config.chain.id,
    networkLabel: config.mode === 'live' ? 'BNB Chain' : 'Local test chain',
    paymentMethods: config.mode === 'live' ? ['noir', 'qr'] : ['simulated'],
    unavailableReason: d ? null : 'The contracts are not deployed on this network yet.',
    now,
    subscribe: () => () => {},

    async featuredPots() {
      return d?.pots ?? [];
    },
    async pot(address) {
      await assertOurs(address);
      return readPot(client, address);
    },
    ledger: (address, length) => readLedger(client, address, length),
    position: (pot, slip) => readSlipPosition(client, pot, slip),
    forwarderOf: (pot, slip) => forwarderOf(pot, slip, requireDeployment().forwarderImplementation),
    async waiting(pot, slip) {
      const forwarder = forwarderOf(pot, slip, requireDeployment().forwarderImplementation);
      return client.readContract({ address: requireDeployment().token, abi: erc20Abi, functionName: 'balanceOf', args: [forwarder] });
    },

    async estimateContribution(tierUsd): Promise<Estimate> {
      const r = await oneClick.quote(
        contributionQuoteRequest({ tierUsd, forwarder: ESTIMATE_FORWARDER, refundTo: ESTIMATE_ZADDR, dry: true, now: now() }),
      );
      return { amountFormatted: r.quote.amountInFormatted, ...(r.quote.amountInUsd ? { usd: r.quote.amountInUsd } : {}), timeEstimate: r.quote.timeEstimate };
    },
    async quoteContribution({ pot, slip, tierUsd, refundTo }) {
      const forwarder = forwarderOf(pot, slip, requireDeployment().forwarderImplementation);
      await Promise.all([assertOurs(pot), assertRelayerReady(config.relayerUrl)]);
      return toSwapQuote(await oneClick.quote(contributionQuoteRequest({ tierUsd, forwarder, refundTo, dry: false, now: now() })));
    },
    async swapStatus(depositAddress) {
      const s = await oneClick.status(depositAddress);
      const delivered = s.swapDetails?.destinationChainTxHashes?.[0]?.explorerUrl;
      return { status: s.status, ...(delivered ? { deliveredUrl: delivered } : {}) };
    },
    ...(config.mode === 'local'
      ? {
          async simulatePayment(depositAddress: string) {
            const response = await fetch(`${config.oneClickUrl}/mock/pay`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ depositAddress }),
            });
            if (!response.ok) throw new Error(`Mock payment failed (${response.status})`);
          },
        }
      : {}),

    sweep: (pot, slip) => relayAndConfirm({ action: 'sweep', pot, slip }),
    release: (pot) => relayAndConfirm({ action: 'release', pot }),

    async estimateRefund(amount): Promise<Estimate> {
      const r = await oneClick.quote(
        refundQuoteRequest({ amount, recipient: ESTIMATE_ZADDR, forwarder: ESTIMATE_FORWARDER, dry: true, now: now() }),
      );
      return {
        amountFormatted: r.quote.amountOutFormatted,
        ...(r.quote.amountOutUsd ? { usd: r.quote.amountOutUsd } : {}),
        timeEstimate: r.quote.timeEstimate,
      };
    },
    async quoteRefund({ pot, slip, amount, recipient }) {
      const forwarder = forwarderOf(pot, slip, requireDeployment().forwarderImplementation);
      const quote = toSwapQuote(await oneClick.quote(refundQuoteRequest({ amount, recipient, forwarder, dry: false, now: now() })));
      if (quote.amountIn !== amount) throw new Error('The swap service quoted a different amount. Try again.');
      return quote;
    },
    submitRefund: ({ pot, slip, to, amount, expiry, signature, depositAddress }) =>
      relayAndConfirm({
        action: 'refund',
        pot,
        slip,
        to: getAddress(to),
        amount,
        expiry,
        signature,
        depositAddress: getAddress(depositAddress),
      }),

    async tryCall(call, from) {
      try {
        await simulate(call, from);
        return { accepted: true };
      } catch (error) {
        const revert = error instanceof BaseError ? error.walk((e) => e instanceof ContractFunctionRevertedError) : null;
        // An RPC's own failures can look like a revert too. Only an error the contract's ABI names is the contract's answer.
        const name = revert instanceof ContractFunctionRevertedError ? revert.data?.errorName : undefined;
        if (name) return { accepted: false, error: name };
        throw error;
      }
    },

    createPotRequest(params: PotParams) {
      const dep = requireDeployment();
      return {
        typedData: createPotTypedData(params, dep.factory, config.chain.id),
        pot: predictPot(params, dep.factory, dep.potImplementation),
      };
    },

    txUrl: (hash: Hex) => (explorer ? `${explorer}/tx/${hash}` : null),
    addressUrl: (address: Address) => (explorer ? `${explorer}/address/${address}` : null),
  };
}

