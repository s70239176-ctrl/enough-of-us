import { describe, expect, it } from 'vitest';
import { getContractAddress, recoverTypedDataAddress, type Address } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  createPotDigest,
  createPotTypedData,
  factoryImplementations,
  forwarderOf,
  predictPot,
  refundDigest,
  refundTypedData,
  type PotParams,
} from './eip712';

/**
 * The same inputs and expected outputs as contracts/test/Vectors.t.sol. Solidity computes them with the real
 * contracts; this file computes them independently with viem. If either side changes, one of the two tests fails.
 */
const FACTORY: Address = '0x1111111111111111111111111111111111111111';
const PAYEE: Address = '0x2222222222222222222222222222222222222222';
const SLIP: Address = '0x3333333333333333333333333333333333333333';
const DEPOSIT: Address = '0x4444444444444444444444444444444444444444';
const CHAIN_ID = 56;
const PAYEE_KEY = '0x00000000000000000000000000000000000000000000000000000000000a11ce';

const params: PotParams = {
  payee: PAYEE,
  goal: 25n * 10n ** 18n,
  deadline: 1_766_086_400n,
  salt: `0x${(42).toString(16).padStart(64, '0')}`,
  title: 'Legal defence pot',
  details: 'Pays one named lawyer if the goal is met.',
};

const EXPECTED = {
  createDigest: '0xab5eb2c2f6bb80bd0b686cb99de34fb52d8fa88019070762669b0d5736f07b5c',
  refundDigest: '0x16147e45c86074c114222c450a6d1f6eb18302dbc56c60e010eb215a56263e83',
  predictedPot: '0x3570606598a2526204bC71d3F9a7977e130F21A4',
  pot: '0xeFf456dc27FA93cb0dA7f120482BD42B04f6B77b',
  potImplementation: '0x15452EC016c4dc8c549E7fe6Ff4b26324Ea8b7A4',
  forwarderImplementation: '0x8F7a45eBDe059392E46A46DCc14AB24681A961Ea',
  forwarder: '0x6A31Cb5CA3e31B5C080E6e0c4efE9Ab134f39917',
  // A real CREATE deployment from 0x5555…5555 at nonce 7 (test_vectors_implementationsFollowTheFactoryNonce).
  deployedFactory: '0x3f355426F7B1d3f729E4716A5837747242818ACb',
  deployedForwarderImplementation: '0xA97A10ae81BEC053d0bf8f05354168D51c123FD4',
  deployedPotImplementation: '0xb6edb258a8A4442D79a463780E0035197eaAf14A',
} as const;

describe('EIP-712 and CREATE2 vectors shared with Solidity', () => {
  // The vector factory was placed with deployCodeTo, so its implementations come from Solidity, not its nonce.
  const impl = { pot: EXPECTED.potImplementation, forwarder: EXPECTED.forwarderImplementation } as const;
  const payee = privateKeyToAccount(PAYEE_KEY).address;
  const realPot = predictPot({ ...params, payee }, FACTORY, impl.pot);

  it('derives the implementation addresses a real deployment of the factory creates', () => {
    const factory = getContractAddress({ from: '0x5555555555555555555555555555555555555555', nonce: 7n });
    expect(factory).toBe(EXPECTED.deployedFactory);
    expect(factoryImplementations(factory)).toEqual({
      forwarder: EXPECTED.deployedForwarderImplementation,
      pot: EXPECTED.deployedPotImplementation,
    });
  });

  it('computes the payee digest the factory verifies', () => {
    expect(createPotDigest(params, FACTORY, CHAIN_ID)).toBe(EXPECTED.createDigest);
  });

  it('predicts the pot address before it exists', () => {
    expect(predictPot(params, FACTORY, impl.pot)).toBe(EXPECTED.predictedPot);
    expect(realPot).toBe(EXPECTED.pot);
  });

  it('computes the refund digest the pot verifies', () => {
    const digest = refundDigest(
      { slip: SLIP, to: DEPOSIT, amount: 5n * 10n ** 18n, nonce: 0n, expiry: 1_766_090_000n },
      realPot,
      CHAIN_ID,
    );
    expect(digest).toBe(EXPECTED.refundDigest);
  });

  it('predicts the forwarder address 1Click pays', () => {
    expect(forwarderOf(realPot, SLIP, impl.forwarder)).toBe(EXPECTED.forwarder);
  });
});

describe('signatures round-trip through viem accounts', () => {
  it('a payee signature recovers to the payee', async () => {
    const account = privateKeyToAccount(PAYEE_KEY);
    const typed = createPotTypedData({ ...params, payee: account.address }, FACTORY, CHAIN_ID);
    const signature = await account.signTypedData(typed);
    expect(await recoverTypedDataAddress({ ...typed, signature })).toBe(account.address);
  });

  it('a refund signed for one pot recovers to someone else on another pot', async () => {
    const slip = privateKeyToAccount('0x00000000000000000000000000000000000000000000000000000000000051e9');
    const message = { slip: slip.address, to: DEPOSIT, amount: 5n, nonce: 0n, expiry: 1n };
    const potA: Address = '0x000000000000000000000000000000000000000a';
    const potB: Address = '0x000000000000000000000000000000000000000b';
    const signature = await slip.signTypedData(refundTypedData(message, potA, CHAIN_ID));
    expect(await recoverTypedDataAddress({ ...refundTypedData(message, potA, CHAIN_ID), signature })).toBe(slip.address);
    expect(await recoverTypedDataAddress({ ...refundTypedData(message, potB, CHAIN_ID), signature })).not.toBe(
      slip.address,
    );
  });
});
