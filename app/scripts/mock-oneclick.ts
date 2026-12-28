/**
 * A stand-in for the 1Click swap API, for local tests only. It speaks the real API's request and response shapes but
 * holds no ZEC: `POST /mock/pay` pretends the ZEC payment was made, and `POST /mock/fail` makes a swap fail so the
 * refund path can be tested. USDT on the BNB Chain side is really moved on the local fork.
 */
import { type Server, createServer } from 'node:http';
import { type Address, type Hex, getAddress, isAddress } from 'viem';
import { ASSET_BSC_USDT, ASSET_ZEC, USDT_DECIMALS, ZEC_DECIMALS } from '../src/lib/constants';
import type { QuoteRequest, QuoteResponse, StatusResponse, SwapStatus } from '../src/lib/oneclick';
import { formatUnits } from 'viem';

/** Prices close to the live dry quotes of 22 Dec 2026, so amounts look realistic. */
const ZEC_USD = 610;
const REFUND_COST_USD = 0.21;

export interface MockChain {
  usdtBalance(address: Address): Promise<bigint>;
  /** Credits USDT out of thin air on the local fork, as a swap delivery would. */
  deliverUsdt(to: Address, amount: bigint): Promise<Hex>;
  newDepositAddress(): Address;
}

interface Swap {
  response: QuoteResponse;
  status: SwapStatus;
  direction: 'in' | 'out';
  failNext: boolean;
  delivery?: Hex;
}

export async function startMockOneClick(chain: MockChain, port: number) {
  const swaps = new Map<string, Swap>();
  let counter = 0;

  function quote(request: QuoteRequest): QuoteResponse {
    const inbound = request.originAsset === ASSET_ZEC && request.destinationAsset === ASSET_BSC_USDT;
    const outbound = request.originAsset === ASSET_BSC_USDT && request.destinationAsset === ASSET_ZEC;
    if (!inbound && !outbound) throw new Error('tokenIn is not valid');
    if (inbound !== (request.swapType === 'EXACT_OUTPUT')) throw new Error('unexpected swapType for this direction');
    if (!isAddress(inbound ? request.recipient : request.refundTo)) throw new Error('recipient is not valid');
    const amount = BigInt(request.amount);
    const usd = Number(formatUnits(amount, USDT_DECIMALS));
    const zats = BigInt(Math.round((inbound ? (usd * 1.014) / ZEC_USD : (usd - REFUND_COST_USD) / ZEC_USD) * 10 ** ZEC_DECIMALS));
    counter += 1;
    const [amountIn, amountOut] = inbound ? [zats, amount] : [amount, zats];
    const [inDecimals, outDecimals] = inbound ? [ZEC_DECIMALS, USDT_DECIMALS] : [USDT_DECIMALS, ZEC_DECIMALS];
    const response: QuoteResponse = {
      correlationId: `mock-${counter}`,
      timestamp: new Date().toISOString(),
      signature: 'ed25519:mock',
      quoteRequest: request,
      quote: {
        ...(request.dry
          ? {}
          : {
              depositAddress: inbound ? `t1MockDepositAddress${String(counter).padStart(15, '1')}` : chain.newDepositAddress(),
              deadline: request.deadline,
            }),
        amountIn: amountIn.toString(),
        amountInFormatted: formatUnits(amountIn, inDecimals),
        amountInUsd: (inbound ? usd * 1.014 : usd).toFixed(4),
        amountOut: amountOut.toString(),
        amountOutFormatted: formatUnits(amountOut, outDecimals),
        amountOutUsd: (inbound ? usd : usd - REFUND_COST_USD).toFixed(4),
        timeEstimate: inbound ? 460 : 152,
      },
    };
    if (response.quote.depositAddress) {
      swaps.set(response.quote.depositAddress, {
        response,
        status: 'PENDING_DEPOSIT',
        direction: inbound ? 'in' : 'out',
        failNext: false,
      });
    }
    return response;
  }

  /** A refund deposit is seen on-chain, exactly as 1Click would see it. */
  async function settleOutbound(address: string, swap: Swap) {
    if (swap.direction !== 'out' || swap.status !== 'PENDING_DEPOSIT') return;
    const needed = BigInt(swap.response.quote.amountIn);
    if ((await chain.usdtBalance(getAddress(address))) < needed) return;
    // Two status checks can get here together. Only the first may settle the swap.
    if ((swap.status as SwapStatus) !== 'PENDING_DEPOSIT') return;
    if (swap.failNext) {
      swap.status = 'PROCESSING';
      swap.delivery = await chain.deliverUsdt(getAddress(swap.response.quoteRequest.refundTo), needed);
      swap.status = 'REFUNDED';
    } else {
      swap.status = 'SUCCESS';
    }
  }

  function find(address: unknown): Swap {
    const swap = typeof address === 'string' ? swaps.get(address) : undefined;
    if (!swap) throw Object.assign(new Error('Deposit address not found'), { status: 404 });
    return swap;
  }

  function statusOf(swap: Swap): StatusResponse {
    return {
      correlationId: swap.response.correlationId,
      status: swap.status,
      updatedAt: new Date().toISOString(),
      quoteResponse: swap.response,
      swapDetails: swap.delivery ? { destinationChainTxHashes: [{ hash: swap.delivery, explorerUrl: '' }] } : {},
    };
  }

  async function route(method: string, url: URL, body: Record<string, unknown>): Promise<unknown> {
    switch (`${method} ${url.pathname}`) {
      case 'POST /v0/quote':
        return quote(body as unknown as QuoteRequest);
      case 'GET /v0/status': {
        const address = url.searchParams.get('depositAddress') ?? '';
        const swap = find(address);
        await settleOutbound(address, swap);
        return statusOf(swap);
      }
      case 'POST /v0/deposit/submit':
        return statusOf(find(body.depositAddress));
      case 'POST /mock/pay': {
        const swap = find(body.depositAddress);
        if (swap.direction === 'in' && swap.status === 'PENDING_DEPOSIT') {
          swap.status = 'PROCESSING';
          swap.delivery = await chain.deliverUsdt(getAddress(swap.response.quoteRequest.recipient), BigInt(swap.response.quote.amountOut));
          swap.status = 'SUCCESS';
        }
        return { ok: true };
      }
      case 'POST /mock/fail':
        find(body.depositAddress).failNext = true;
        return { ok: true };
      default:
        throw Object.assign(new Error('Not found'), { status: 404 });
    }
  }

  const server: Server = createServer((req, res) => {
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors).end();
      return;
    }
    let text = '';
    req.on('data', (chunk: Buffer) => (text += chunk.toString()));
    req.on('end', () => {
      Promise.resolve()
        .then(() => route(req.method ?? 'GET', new URL(req.url ?? '/', 'http://mock'), text ? (JSON.parse(text) as Record<string, unknown>) : {}))
        .then(
          (result) => res.writeHead(200, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify(result)),
          (error: Error & { status?: number }) =>
            res.writeHead(error.status ?? 400, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify({ message: error.message })),
        );
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return { url: `http://127.0.0.1:${port}`, close: () => server.close() };
}
