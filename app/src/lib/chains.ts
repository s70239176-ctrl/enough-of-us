import { defineChain } from 'viem';
import { BSC_CHAIN_ID } from './constants';

/** BNB Chain's own public RPC endpoints, first choice first. */
export const BSC_PUBLIC_RPCS = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'] as const;

/**
 * BNB Smart Chain, defined here rather than taken from viem/chains so that a wallet asked to add the network is
 * offered BNB Chain's own RPC endpoint (viem's default is a third-party one).
 */
export const bnbChain = defineChain({
  id: BSC_CHAIN_ID,
  name: 'BNB Smart Chain',
  blockTime: 750,
  nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 },
  rpcUrls: { default: { http: [...BSC_PUBLIC_RPCS] } },
  blockExplorers: { default: { name: 'BscScan', url: 'https://bscscan.com' } },
  contracts: { multicall3: { address: '0xca11bde05977b3631167028862be2a173976ca11', blockCreated: 15921452 } },
});
