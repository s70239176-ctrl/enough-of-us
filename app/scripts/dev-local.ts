/**
 * `npm run dev:local`: the local stack plus the site itself, to click through with real contracts and no real money.
 * Prints a ready-made slip whose pot has already missed its goal, so the refund can be tried straight away.
 */
import { createServer } from 'vite';
import { createChainBackend } from '../src/backend/chain';
import { SAMPLE_SHIELDED_ADDRESSES } from '../src/lib/sampleAddresses';
import { encodeSlip, newSlip, slipAddress } from '../src/lib/slip';
import { LOCAL_CHAIN_ID, startLocalStack } from './local-stack';

const stack = await startLocalStack();
const stop = () => {
  stack.close();
  process.exit();
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
process.once('unhandledRejection', (error) => {
  console.error(error instanceof Error ? error.message.split('\n').slice(0, 3).join('\n') : error);
  stack.close();
  process.exit(1);
});

const backend = createChainBackend({
  mode: 'local',
  chain: stack.chain,
  rpcUrls: [stack.urls.rpc],
  relayerUrl: stack.urls.relayer,
  oneClickUrl: stack.urls.oneClick,
  deployment: stack.deployment,
});

const missed = await stack.createPot({
  title: 'Local test: missed goal',
  details: 'Its deadline has passed. Load the printed slip to take the refund.',
  goalUsd: 50,
  seconds: 330,
});
const slip = newSlip({ chainId: LOCAL_CHAIN_ID, pot: missed, tierUsd: 10, now: backend.now() });
const quote = await backend.quoteContribution({
  pot: missed,
  slip: slipAddress(slip),
  tierUsd: 10,
  refundTo: SAMPLE_SHIELDED_ADDRESSES.contribution,
});
await backend.simulatePayment!(quote.depositAddress);
await backend.sweep(missed, slipAddress(slip));
await stack.warp(331);

const open = await stack.createPot({
  title: 'Local test: open fund',
  details: 'Two $5 contributions meet this goal.',
  goalUsd: 10,
  seconds: 86_400,
});

stack.deployment.pots = [
  { address: open, label: 'Local test: open fund' },
  { address: missed, label: 'Local test: missed goal' },
];
Object.assign(process.env, {
  VITE_NETWORK: 'local',
  VITE_RPC_URL: stack.urls.rpc,
  VITE_RELAYER_URL: stack.urls.relayer,
  VITE_ONECLICK_URL: stack.urls.oneClick,
  VITE_LOCAL_DEPLOYMENT: JSON.stringify(stack.deployment),
});
const vite = await createServer({ server: { port: Number(process.env.PORT ?? 5174), strictPort: true, host: '127.0.0.1' } });
await vite.listen();
vite.printUrls();
console.log(`\nSlip for the missed fund:\n${encodeSlip(slip)}\n`);
