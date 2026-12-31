/**
 * The payee's EVM wallet (any EIP-1193 browser wallet), used only to create a pot: the payee signs the pot's terms
 * and submits them. Contributors never need one.
 */
import {
  type Address,
  type Chain,
  type EIP1193Provider,
  type Hex,
  createPublicClient,
  createWalletClient,
  custom,
  http,
} from 'viem';
import { potFactoryAbi } from './abi.generated';
import { createPotTypedData, type PotParams } from './eip712';

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

export const hasBrowserWallet = (): boolean => typeof window !== 'undefined' && Boolean(window.ethereum);

export async function connectPayee(chain: Chain): Promise<Address> {
  if (!window.ethereum) throw new Error('No browser wallet found. Install one (for example MetaMask) to open a fund.');
  const wallet = createWalletClient({ chain, transport: custom(window.ethereum) });
  const [account] = await wallet.requestAddresses();
  if (!account) throw new Error('The wallet did not share an account.');
  try {
    await wallet.switchChain({ id: chain.id });
  } catch {
    await wallet.addChain({ chain });
    await wallet.switchChain({ id: chain.id });
  }
  return account;
}

/** The payee signs the exact terms, then submits them; resolves once the pot exists. */
export async function signAndCreatePot(input: {
  chain: Chain;
  rpcUrl: string;
  factory: Address;
  payee: Address;
  params: PotParams;
  /** Where the fund will be. */
  pot: Address;
  onSigned?: () => void;
}): Promise<Hex | null> {
  if (!window.ethereum) throw new Error('No browser wallet found.');
  const wallet = createWalletClient({ chain: input.chain, transport: custom(window.ethereum) });
  const signature = await wallet.signTypedData({
    account: input.payee,
    ...createPotTypedData(input.params, input.factory, input.chain.id),
  });
  input.onSigned?.();
  const client = createPublicClient({ chain: input.chain, transport: http(input.rpcUrl) });
  try {
    const hash = await wallet.writeContract({
      account: input.payee,
      address: input.factory,
      abi: potFactoryAbi,
      functionName: 'createPot',
      args: [input.params, signature],
    });
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (receipt.status !== 'success') throw new Error('Opening the fund failed on-chain.');
    return hash;
  } catch (error) {
    // Anyone who sees the signed terms may submit them first. That opens the very same fund, so it isn't a failure.
    const opened = await client
      .readContract({ address: input.factory, abi: potFactoryAbi, functionName: 'isPot', args: [input.pot] })
      .catch(() => false);
    if (opened) return null;
    throw error;
  }
}
