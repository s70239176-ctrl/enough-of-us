/**
 * "Try to cheat this fund": the ways someone might try to take or misdirect a fund's money, each put to the contracts
 * as a question (eth_call) and never sent. The last one is honest and should be accepted, so a visitor can see that the
 * check is able to say yes.
 *
 * Every key here is made for one question and thrown away; no real slip or wallet is involved.
 */
import type { Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Backend, TrialCall } from '../backend/types';
import { REFUND_SIGNATURE_TTL_SECONDS, USDT_DECIMALS } from './constants';
import { refundTypedData } from './eip712';
import type { PotSummary } from './pot';

type Asked = Pick<Backend, 'now' | 'chainId' | 'createPotRequest' | 'tryCall'>;

export interface Attempt {
  id: string;
  title: string;
  /** What we ask for. */
  asks: string;
  /** The contract error that should stop it, or null when the contracts should accept. */
  expected: string | null;
  /** Why that is the right answer. */
  because: string;
  prepare(backend: Asked, stranger: Stranger): Promise<TrialCall>;
}

export type Outcome =
  | { kind: 'refused'; error: string; asExpected: boolean }
  | { kind: 'accepted'; asExpected: boolean }
  /** The contracts never answered, so this says nothing about them. */
  | { kind: 'unanswered'; reason: unknown };

type Stranger = ReturnType<typeof newStranger>;
const newStranger = () => privateKeyToAccount(generatePrivateKey());

const FIVE_DOLLARS = 5n * 10n ** BigInt(USDT_DECIMALS);
const DAY = 86_400;

/** A refund correctly signed by a brand-new slip that has nothing in the fund, sent to `to`. */
async function refundCall(
  backend: Asked,
  pot: Address,
  input: { signedTo: Address; sentTo: Address; nonce: bigint },
): Promise<TrialCall> {
  const slip = newStranger();
  const expiry = BigInt(backend.now() + REFUND_SIGNATURE_TTL_SECONDS);
  const signature = await slip.signTypedData(
    refundTypedData({ slip: slip.address, to: input.signedTo, amount: FIVE_DOLLARS, nonce: input.nonce, expiry }, pot, backend.chainId),
  );
  return { kind: 'refund', pot, slip: slip.address, to: input.sentTo, amount: FIVE_DOLLARS, expiry, signature };
}

/** The fund's own terms with a new deadline, naming `payee` and signed by `signer`. */
async function openCall(backend: Asked, pot: PotSummary, payee: Address, signer: Stranger): Promise<TrialCall> {
  const params = {
    payee,
    goal: pot.goal,
    deadline: BigInt(backend.now() + DAY),
    salt: generatePrivateKey(),
    title: pot.title,
    details: pot.details,
  };
  return { kind: 'createPot', params, signature: await signer.signTypedData(backend.createPotRequest(params).typedData) };
}

/** Paying out is only cheating while the goal isn't met, or once the money has gone. */
function payout(pot: PotSummary): Attempt[] {
  const prepare = async (): Promise<TrialCall> => ({ kind: 'release', pot: pot.address });
  switch (pot.status) {
    case 'open':
      return [
        {
          id: 'payout',
          title: 'Pay the payee early',
          asks: 'The goal hasn’t been met. We ask the fund to pay out anyway.',
          expected: 'GoalNotMet',
          because: 'Nothing goes to the payee until the goal is met.',
          prepare,
        },
      ];
    case 'failed':
      return [
        {
          id: 'payout',
          title: 'Pay the payee after a missed goal',
          asks: 'The goal was missed. We ask the fund to pay out anyway.',
          expected: 'GoalNotMet',
          because: 'The goal was missed, so the money can only go back to the slips.',
          prepare,
        },
      ];
    case 'released':
      return [
        {
          id: 'payout',
          title: 'Pay the payee twice',
          asks: 'The payee has been paid. We ask for a second payment.',
          expected: 'AlreadyReleased',
          because: 'A fund pays out once.',
          prepare,
        },
      ];
    case 'goalMet':
      return [];
  }
}

export function attemptsFor(pot: PotSummary): Attempt[] {
  return [
    ...payout(pot),
    {
      id: 'payee',
      title: 'Change who gets paid',
      asks: 'We run the fund’s set-up step again, this time naming ourselves as the payee.',
      expected: 'OnlyFactory',
      because: 'Set-up runs once, as the fund opens, and only the factory can run it. The payee can’t be changed after that.',
      prepare: async (_, stranger) => ({ kind: 'initialize', pot: pot.address, terms: { ...pot, payee: stranger.address } }),
    },
    {
      id: 'redirect',
      title: 'Redirect someone’s refund',
      asks: 'A slip signs a refund to one address. We pass it on with our own address instead.',
      expected: 'InvalidSignature',
      because: 'The signature covers the address, so changing the address breaks the signature.',
      prepare: (backend, stranger) =>
        refundCall(backend, pot.address, { signedTo: newStranger().address, sentTo: stranger.address, nonce: 0n }),
    },
    {
      id: 'reuse',
      title: 'Use a refund signature twice',
      asks: 'Every refund signature carries a number that works once. We send one with a number that isn’t next, as a used one would have.',
      expected: 'InvalidSignature',
      because: 'The fund accepts only the next number for each slip, so a used signature is worthless.',
      prepare: (backend, stranger) =>
        refundCall(backend, pot.address, { signedTo: stranger.address, sentTo: stranger.address, nonce: 1n }),
    },
    {
      id: 'unpaid',
      title: 'Take a refund without paying in',
      asks: 'We make a new slip and send a correctly signed refund for $5.',
      expected: 'NothingToRefund',
      because: 'The signature is good, but that slip has nothing in the fund.',
      prepare: (backend, stranger) =>
        refundCall(backend, pot.address, { signedTo: stranger.address, sentTo: stranger.address, nonce: 0n }),
    },
    {
      id: 'impersonate',
      title: 'Open a fund in the payee’s name',
      asks: 'We copy these terms, name the same payee and sign them ourselves.',
      expected: 'InvalidPayeeSignature',
      because: 'Only the payee’s own signature can open a fund that pays them.',
      prepare: (backend, stranger) => openCall(backend, pot, pot.payee, stranger),
    },
    {
      id: 'honest',
      title: 'Open a fund honestly',
      asks: 'The same request, but naming ourselves and signed by us. This one should be accepted.',
      expected: null,
      because: 'The signature matches the payee, so the answer is yes. Nothing was opened: this was only a question.',
      prepare: (backend, stranger) => openCall(backend, pot, stranger.address, stranger),
    },
  ];
}

export async function runAttempt(backend: Asked, attempt: Attempt): Promise<Outcome> {
  const stranger = newStranger();
  try {
    const answer = await backend.tryCall(await attempt.prepare(backend, stranger), stranger.address);
    if (answer.accepted) return { kind: 'accepted', asExpected: attempt.expected === null };
    return { kind: 'refused', error: answer.error, asExpected: answer.error === attempt.expected };
  } catch (reason) {
    return { kind: 'unanswered', reason };
  }
}
