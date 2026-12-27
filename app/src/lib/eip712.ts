/**
 * The exact bytes the contracts verify, rebuilt in TypeScript: EIP-712 typed data for pot creation and refunds, and
 * the deterministic addresses of pots and forwarders. src/lib/eip712.test.ts checks every value here against the
 * numbers pinned in contracts/test/Vectors.t.sol, so the browser and the contracts can't silently disagree.
 */
import {
  type Address,
  type Hex,
  concatHex,
  getContractAddress,
  hashStruct,
  hashTypedData,
  keccak256,
  padHex,
} from 'viem';

export const DOMAIN_NAME = 'Enough of Us';
export const DOMAIN_VERSION = '1';

export const createPotTypes = {
  CreatePot: [
    { name: 'payee', type: 'address' },
    { name: 'goal', type: 'uint256' },
    { name: 'deadline', type: 'uint64' },
    { name: 'salt', type: 'bytes32' },
    { name: 'title', type: 'string' },
    { name: 'details', type: 'string' },
  ],
} as const;

export const refundTypes = {
  Refund: [
    { name: 'slip', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'amount', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'expiry', type: 'uint256' },
  ],
} as const;

/** A pot's terms, exactly as the payee signs them (mirrors PotFactory.PotParams). */
export interface PotParams {
  payee: Address;
  goal: bigint;
  deadline: bigint;
  salt: Hex;
  title: string;
  details: string;
}

export interface RefundMessage {
  slip: Address;
  to: Address;
  amount: bigint;
  nonce: bigint;
  expiry: bigint;
}

export function createPotTypedData(params: PotParams, factory: Address, chainId: number) {
  return {
    domain: { name: DOMAIN_NAME, version: DOMAIN_VERSION, chainId, verifyingContract: factory },
    types: createPotTypes,
    primaryType: 'CreatePot',
    message: params,
  } as const;
}

/** The refund domain's verifying contract is the pot itself, so a signature for one pot is useless on another. */
export function refundTypedData(message: RefundMessage, pot: Address, chainId: number) {
  return {
    domain: { name: DOMAIN_NAME, version: DOMAIN_VERSION, chainId, verifyingContract: pot },
    types: refundTypes,
    primaryType: 'Refund',
    message,
  } as const;
}

export const createPotDigest = (params: PotParams, factory: Address, chainId: number): Hex =>
  hashTypedData(createPotTypedData(params, factory, chainId));

export const refundDigest = (message: RefundMessage, pot: Address, chainId: number): Hex =>
  hashTypedData(refundTypedData(message, pot, chainId));

/** The pot's CREATE2 salt: the EIP-712 struct hash of its terms (PotFactory._structHash). */
export const potSalt = (params: PotParams): Hex =>
  hashStruct({ data: params, types: createPotTypes, primaryType: 'CreatePot' });

/** keccak256 of the EIP-1167 minimal proxy init code, as OpenZeppelin's Clones library deploys it. */
export function cloneInitCodeHash(implementation: Address): Hex {
  return keccak256(
    concatHex(['0x3d602d80600a3d3981f3363d3d373d3d3d363d73', implementation, '0x5af43d82803e903d91602b57fd5bf3']),
  );
}

/** Clones.predictDeterministicAddress(implementation, salt, deployer). */
export function predictClone(implementation: Address, salt: Hex, deployer: Address): Address {
  return getContractAddress({ opcode: 'CREATE2', from: deployer, salt, bytecodeHash: cloneInitCodeHash(implementation) });
}

export const predictPot = (params: PotParams, factory: Address, potImplementation: Address): Address =>
  predictClone(potImplementation, potSalt(params), factory);

/** Pot.forwarderOf(slip): where 1Click delivers a slip's contribution. */
export const forwarderOf = (pot: Address, slip: Address, forwarderImplementation: Address): Address =>
  predictClone(forwarderImplementation, padHex(slip, { size: 32 }), pot);

/** The factory deploys the forwarder implementation (nonce 1) and then the pot implementation (nonce 2). */
export function factoryImplementations(factory: Address): { forwarder: Address; pot: Address } {
  return {
    forwarder: getContractAddress({ from: factory, nonce: 1n }),
    pot: getContractAddress({ from: factory, nonce: 2n }),
  };
}
