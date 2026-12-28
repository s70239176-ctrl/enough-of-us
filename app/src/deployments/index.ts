/**
 * The one canonical deployment per chain, written by scripts/deployment.ts from the deployment transaction
 * itself. The app, the relayer and the proof page all read it. (Local test runs keep theirs in memory.)
 */
import type { Address, Hex } from 'viem';

export interface Evidence {
  label: string;
  kind: 'bsc-tx' | 'zcash-tx' | 'swap';
  /** Transaction hash, Zcash txid, or 1Click deposit address. */
  ref: string;
  note?: string;
}

export interface Deployment {
  chainId: number;
  factory: Address;
  potImplementation: Address;
  forwarderImplementation: Address;
  token: Address;
  deployBlock: number;
  deployTx: Hex;
  deployedAt: string;
  /** Where anyone can check that the published source is what's running. */
  verifiedOn?: ('sourcify' | 'bscscan')[];
  /** The demo pots shown on the home page. */
  pots: { address: Address; label: string; story?: string }[];
  evidence: Evidence[];
}

const files = import.meta.glob<{ default: Deployment }>('./*.json', { eager: true });

export function deploymentFor(chainId: number): Deployment | null {
  return files[`./${chainId}.json`]?.default ?? null;
}
