/**
 * Keeps src/deployments/56.json, the one canonical record of what is live. Every on-chain fact is read from BNB
 * Chain, never typed in, and an address or transaction that doesn't check out is refused.
 *
 *   npm run deployment -- record                              after `forge script … --broadcast`
 *   npm run deployment -- add-pot <address> "<label>" ["<story>"]
 *   npm run deployment -- add-evidence <bsc-tx|zcash-tx|swap> <hash, txid or deposit address> "<label>" ["<note>"]
 *   npm run deployment -- mark-verified <sourcify|bscscan>    once the source shows there
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Address, type Hex, type PublicClient, createPublicClient, getAddress, http, isAddress, isHash, parseUnits } from 'viem';
import type { Deployment, Evidence } from '../src/deployments';
import { potAbi, potFactoryAbi } from '../src/lib/abi.generated';
import { BSC_PUBLIC_RPCS, bnbChain } from '../src/lib/chains';
import { BSC_USDT, MAX_GOAL_USD, MIN_GOAL_USD, USDT_DECIMALS } from '../src/lib/constants';
import { OneClickClient } from '../src/lib/oneclick';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
export const deploymentPath = (chainId: number) => path(`../src/deployments/${chainId}.json`);

export function saveDeployment(deployment: Deployment) {
  writeFileSync(deploymentPath(deployment.chainId), `${JSON.stringify(deployment, null, 2)}\n`);
}

/** Reads a factory deployment back from the chain and checks it was deployed with the terms this repo documents. */
export async function describeDeployment(client: PublicClient, deployTx: Hex, expectedToken: Address): Promise<Deployment> {
  const receipt = await client.getTransactionReceipt({ hash: deployTx });
  if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error('That transaction did not deploy a contract.');
  const factory = { address: getAddress(receipt.contractAddress), abi: potFactoryAbi } as const;
  const [token, minGoal, maxGoal, potImplementation, forwarderImplementation, block, chainId] = await Promise.all([
    client.readContract({ ...factory, functionName: 'TOKEN' }),
    client.readContract({ ...factory, functionName: 'MIN_GOAL' }),
    client.readContract({ ...factory, functionName: 'MAX_GOAL' }),
    client.readContract({ ...factory, functionName: 'POT_IMPLEMENTATION' }),
    client.readContract({ ...factory, functionName: 'FORWARDER_IMPLEMENTATION' }),
    client.getBlock({ blockNumber: receipt.blockNumber }),
    client.getChainId(),
  ]);
  if (token !== expectedToken) throw new Error(`The factory uses ${token}, not ${expectedToken}.`);
  if (minGoal !== parseUnits(String(MIN_GOAL_USD), USDT_DECIMALS) || maxGoal !== parseUnits(String(MAX_GOAL_USD), USDT_DECIMALS)) {
    throw new Error('The factory’s goal limits differ from src/lib/constants.ts.');
  }
  return {
    chainId,
    factory: factory.address,
    potImplementation,
    forwarderImplementation,
    token,
    deployBlock: Number(receipt.blockNumber),
    deployTx,
    deployedAt: new Date(Number(block.timestamp) * 1000).toISOString(),
    pots: [],
    evidence: [],
  };
}

function load(): Deployment {
  const file = deploymentPath(bnbChain.id);
  if (!existsSync(file)) throw new Error('Nothing recorded yet. Deploy, then run: npm run deployment -- record');
  return JSON.parse(readFileSync(file, 'utf8')) as Deployment;
}

/** The deployment transaction from Foundry's own broadcast record. */
function broadcastTx(): Hex {
  const file = path('../../broadcast/Deploy.s.sol/56/run-latest.json');
  if (!existsSync(file)) throw new Error('No broadcast record found. Run the deploy script with --broadcast first.');
  const run = JSON.parse(readFileSync(file, 'utf8')) as { transactions: { hash: Hex; contractName: string; transactionType: string }[] };
  const tx = run.transactions.find((t) => t.contractName === 'PotFactory' && t.transactionType === 'CREATE');
  if (!tx) throw new Error('The broadcast record has no PotFactory deployment.');
  return tx.hash;
}

async function main([command, ...args]: string[]) {
  const client = createPublicClient({ chain: bnbChain, transport: http(process.env.BSC_RPC_URL ?? BSC_PUBLIC_RPCS[0]) });
  switch (command) {
    case 'record': {
      const file = deploymentPath(bnbChain.id);
      const deployTx = (args[0] as Hex | undefined) ?? broadcastTx();
      if (existsSync(file) && load().deployTx !== deployTx) {
        throw new Error(`${file} already records another deployment. Move it aside first: there must be only one.`);
      }
      const deployment = await describeDeployment(client, deployTx, BSC_USDT);
      const previous = existsSync(file) ? load() : null;
      saveDeployment(previous ? { ...deployment, ...(previous.verifiedOn ? { verifiedOn: previous.verifiedOn } : {}), pots: previous.pots, evidence: previous.evidence } : deployment);
      return `Recorded factory ${deployment.factory}`;
    }
    case 'add-pot': {
      const [address, label, story] = args;
      if (!address || !isAddress(address) || !label) throw new Error('Usage: add-pot <address> "<label>" ["<story>"]');
      const deployment = load();
      const pot = getAddress(address);
      const isPot = await client.readContract({ address: deployment.factory, abi: potFactoryAbi, functionName: 'isPot', args: [pot] });
      if (!isPot) throw new Error('That address is not a pot made by the recorded factory.');
      const title = await client.readContract({ address: pot, abi: potAbi, functionName: 'title' });
      deployment.pots = [...deployment.pots.filter((p) => p.address !== pot), { address: pot, label, ...(story ? { story } : {}) }];
      saveDeployment(deployment);
      return `Added pot “${title}”`;
    }
    case 'add-evidence': {
      const [kind, ref, label, note] = args;
      if (!ref || !label) throw new Error('Usage: add-evidence <bsc-tx|zcash-tx|swap> <ref> "<label>" ["<note>"]');
      if (kind === 'bsc-tx') {
        if (!isHash(ref)) throw new Error('A BNB Chain transaction hash is 0x and 64 hex characters.');
        const receipt = await client.getTransactionReceipt({ hash: ref });
        if (receipt.status !== 'success') throw new Error('That transaction failed on-chain; it is not evidence.');
      } else if (kind === 'swap') {
        const { status } = await new OneClickClient().status(ref);
        if (status !== 'SUCCESS' && status !== 'REFUNDED') throw new Error(`That swap is ${status}; add it once it has finished.`);
      } else if (kind !== 'zcash-tx' || !/^[0-9a-f]{64}$/.test(ref)) {
        throw new Error('Expected bsc-tx, swap, or zcash-tx with a 64-character txid.');
      }
      const deployment = load();
      const entry: Evidence = { kind: kind as Evidence['kind'], ref, label, ...(note ? { note } : {}) };
      deployment.evidence = [...deployment.evidence.filter((e) => e.ref !== ref), entry];
      saveDeployment(deployment);
      return `Added evidence: ${label}`;
    }
    case 'mark-verified': {
      const [site] = args;
      if (site !== 'sourcify' && site !== 'bscscan') throw new Error('Usage: mark-verified <sourcify|bscscan>');
      const deployment = load();
      // Sourcify can be asked. BscScan needs an account key, so for that one a person has to look.
      if (site === 'sourcify') {
        for (const address of [deployment.factory, deployment.potImplementation, deployment.forwarderImplementation]) {
          const response = await fetch(`https://sourcify.dev/server/v2/contract/${deployment.chainId}/${address}`);
          const { match } = (await response.json()) as { match?: string | null };
          if (!match) throw new Error(`Sourcify has no verified source for ${address} yet.`);
        }
      }
      saveDeployment({ ...deployment, verifiedOn: [...new Set([...(deployment.verifiedOn ?? []), site])] });
      return `Marked as verified on ${site}`;
    }
    default:
      throw new Error('Commands: record, add-pot, add-evidence, mark-verified');
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(console.log, (error: unknown) => {
    console.error(error instanceof Error ? error.message.split('\n')[0] : error);
    process.exitCode = 1;
  });
}
