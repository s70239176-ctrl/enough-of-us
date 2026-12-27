/**
 * Which backend a page talks to. Practice routes always use practice money. Every other route uses BNB Chain
 * mainnet, or the local test chain when built with VITE_NETWORK=local (the end-to-end and browser checks).
 */
import { type Chain, defineChain } from 'viem';
import { createChainBackend } from './backend/chain';
import { type PracticeBackend, createPracticeBackend } from './backend/practice';
import type { Backend } from './backend/types';
import { type Deployment, deploymentFor } from './deployments';
import { BSC_PUBLIC_RPCS, bnbChain } from './lib/chains';
import { BSC_CHAIN_ID } from './lib/constants';
import { MemoryStorage, SlipStore, type KeyValueStorage } from './lib/slip';

const env = import.meta.env;
const list = (value: string | undefined, fallback: string[]) =>
  value ? value.split(',').map((s) => s.trim()).filter(Boolean) : fallback;

export const NETWORK: 'live' | 'local' = env.VITE_NETWORK === 'local' ? 'local' : 'live';
export const REPO_URL: string | undefined = env.VITE_REPO_URL || undefined;

const LOCAL_CHAIN_ID = 31337;
const LOCAL_RPC = env.VITE_RPC_URL ?? 'http://127.0.0.1:28545';

/** The chain non-practice pages use, and the RPC endpoints they read it through. */
export const CHAIN: Chain =
  NETWORK === 'local'
    ? defineChain({
        id: LOCAL_CHAIN_ID,
        name: 'Local BNB Chain fork',
        nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 },
        rpcUrls: { default: { http: [LOCAL_RPC] } },
      })
    : bnbChain;
export const RPC_URLS: readonly string[] =
  NETWORK === 'local'
    ? [LOCAL_RPC]
    : list(env.VITE_BSC_RPC_URLS, [...BSC_PUBLIC_RPCS]);

let chainBackend: Backend | undefined;
let practiceBackend: PracticeBackend | undefined;

function createLiveOrLocal(): Backend {
  if (NETWORK === 'local') {
    return createChainBackend({
      mode: 'local',
      chain: CHAIN,
      rpcUrls: RPC_URLS,
      relayerUrl: env.VITE_RELAYER_URL ?? 'http://127.0.0.1:28788/api',
      oneClickUrl: env.VITE_ONECLICK_URL ?? 'http://127.0.0.1:28787',
      deployment: chainDeployment(),
    });
  }
  return createChainBackend({
    mode: 'live',
    chain: CHAIN,
    rpcUrls: RPC_URLS,
    relayerUrl: env.VITE_RELAYER_URL ?? '/api',
    explorerUrl: 'https://bscscan.com',
    deployment: chainDeployment(),
  });
}

export function backendFor(practice: boolean): Backend {
  if (practice) return practiceMode();
  return (chainBackend ??= createLiveOrLocal());
}

export function practiceMode(): PracticeBackend {
  return (practiceBackend ??= createPracticeBackend(safeLocalStorage()));
}

/** The canonical deployment (src/deployments/56.json), or the one scripts/dev-local.ts just made on the local fork. */
export function chainDeployment(): Deployment | null {
  if (NETWORK === 'live') return deploymentFor(BSC_CHAIN_ID);
  return env.VITE_LOCAL_DEPLOYMENT ? (JSON.parse(env.VITE_LOCAL_DEPLOYMENT) as Deployment) : null;
}

/** localStorage when the browser allows it; otherwise memory for this visit (the page then says so). */
function safeLocalStorage(): Storage | null {
  try {
    const probe = '__enough_of_us_probe__';
    globalThis.localStorage.setItem(probe, '1');
    globalThis.localStorage.removeItem(probe);
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export const storageIsPersistent = safeLocalStorage() !== null;
export const slipStore = new SlipStore((safeLocalStorage() as KeyValueStorage | null) ?? new MemoryStorage());
