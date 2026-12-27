/**
 * The relayer as deployed (see scripts/build-vercel.ts). Configuration comes from the host's environment:
 *   RELAYER_PRIVATE_KEY  a wallet that holds only a little BNB for gas, and nothing else
 *   BSC_RPC_URLS         optional, comma-separated
 */
import { parseGwei, parseUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { deploymentFor } from '../src/deployments';
import { BSC_PUBLIC_RPCS, bnbChain } from '../src/lib/chains';
import { MIN_RELAYED_SWEEP_USD, USDT_DECIMALS } from '../src/lib/constants';
import { OneClickClient } from '../src/lib/oneclick';
import { createRelayerChain } from './chain';
import { toNodeHandler } from './node';
import { createRelayer } from './relay';

function build(): (request: Request) => Promise<Response> {
  const key = process.env.RELAYER_PRIVATE_KEY?.trim();
  const deployment = deploymentFor(bnbChain.id);
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key) || !deployment) {
    const error = deployment ? 'The relayer is not configured yet.' : 'The contracts are not deployed yet.';
    return async () => Response.json({ ok: false, error }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
  const rpcUrls = process.env.BSC_RPC_URLS?.split(',').map((s) => s.trim()).filter(Boolean);
  const oneClick = new OneClickClient();
  return createRelayer({
    chain: createRelayerChain({
      chain: bnbChain,
      rpcUrls: rpcUrls?.length ? rpcUrls : BSC_PUBLIC_RPCS,
      account: privateKeyToAccount(key as `0x${string}`),
      factory: deployment.factory,
      token: deployment.token,
      maxGasPriceWei: parseGwei('3'),
    }),
    reportDeposit: (deposit) => oneClick.submitDeposit(deposit.txHash, deposit.depositAddress).then(() => undefined),
    minSweep: parseUnits(String(MIN_RELAYED_SWEEP_USD), USDT_DECIMALS),
    log: (line) => console.log(`relay: ${line}`),
  });
}

export default toNodeHandler(build());
