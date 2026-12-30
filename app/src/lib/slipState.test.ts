import { describe, expect, it } from 'vitest';
import { PAYMENT_OVERDUE_SECONDS } from './constants';
import { type SlipFacts, slipState, unseenPayment } from './slipState';

const USDT = 10n ** 18n;
const none = { credited: 0n, late: 0n, nonce: 0n, refundable: 0n };
const facts = (over: Partial<SlipFacts>): SlipFacts => ({ fund: 'open', position: none, waiting: 0n, ...over });
const counted = { ...none, credited: 5n * USDT };
const owed = { ...counted, refundable: 5n * USDT };

describe('what a slip says, and what it offers next', () => {
  it('follows a payment in, and looks again by itself while money is moving', () => {
    expect(slipState(facts({}))).toEqual({ next: null, text: 'No payment has arrived for this slip yet.' });
    for (const status of ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'PROCESSING', 'SUCCESS'] as const) {
      expect(slipState(facts({ inbound: { status, expired: false } })).next).toBe('wait');
    }
    expect(slipState(facts({ waiting: 5n * USDT }))).toMatchObject({ next: 'sweep', text: expect.stringMatching(/ready to go into the fund/) });
    expect(slipState(facts({ position: counted }))).toEqual({ next: null, text: '$5.00 counted toward the goal.' });
  });

  it('says where the money went when the payment failed, and stops asking', () => {
    const s = slipState(facts({ inbound: { status: 'REFUNDED', expired: false } }));
    expect(s).toEqual({ next: null, text: 'The swap could not complete, so your ZEC went back to your return address.' });
  });

  it('warns against paying an address whose price has run out', () => {
    const s = slipState(facts({ inbound: { status: 'PENDING_DEPOSIT', expired: true } }));
    expect(s.next).toBeNull();
    expect(s.text).toMatch(/Don’t send anything/);
    // A payment already seen is still followed to the end.
    expect(slipState(facts({ inbound: { status: 'PROCESSING', expired: true } })).next).toBe('wait');
  });

  it('offers a late payment back', () => {
    expect(slipState(facts({ fund: 'failed', waiting: 5n * USDT })).text).toMatch(/too late to count/);
    expect(slipState(facts({ fund: 'released', position: { ...none, late: 5n * USDT, refundable: 5n * USDT } })).next).toBe('refund');
  });

  it('follows a refund out', () => {
    expect(slipState(facts({ fund: 'failed', position: owed }))).toEqual({ next: 'refund', text: '$5.00 is yours to take back.' });
    expect(slipState(facts({ fund: 'failed', refund: { status: 'PROCESSING' } })).next).toBe('wait');
    expect(slipState(facts({ fund: 'failed', refund: { status: null } })).next).toBe('wait');
    expect(slipState(facts({ fund: 'failed', refund: { status: 'SUCCESS' } }))).toMatchObject({ next: null, spent: 'refunded' });
  });

  it('brings a failed refund back round to another try', () => {
    const refund = { status: 'REFUNDED' as const };
    expect(slipState(facts({ fund: 'failed', refund })).next).toBe('wait');
    expect(slipState(facts({ fund: 'failed', refund, waiting: 5n * USDT }))).toMatchObject({ next: 'sweep', text: expect.stringMatching(/came back/) });
    expect(slipState(facts({ fund: 'failed', refund, position: owed }))).toMatchObject({ next: 'refund', text: expect.stringMatching(/didn’t go through/) });
  });

  it('believes the contract over the browser: a refund that was signed but never sent is still owed', () => {
    const s = slipState(facts({ fund: 'failed', position: owed, refund: { status: 'PENDING_DEPOSIT' } }));
    expect(s).toEqual({ next: 'refund', text: '$5.00 is yours to take back.' });
  });

  it('closes the slip once the payee is paid', () => {
    expect(slipState(facts({ fund: 'released', position: counted }))).toMatchObject({ next: null, spent: 'paid' });
  });
});

describe('a payment the swap service never sees', () => {
  const sent = { status: 'PENDING_DEPOSIT', sentAt: 1_000, expiresAt: 1_000 + 3_600 } as const;

  it('is given a fair chance, then questioned', () => {
    expect(unseenPayment({ ...sent, now: sent.sentAt + PAYMENT_OVERDUE_SECONDS - 1 })).toBeNull();
    expect(unseenPayment({ ...sent, now: sent.sentAt + PAYMENT_OVERDUE_SECONDS })).toBe('overdue');
  });

  it('is never sent to an address whose price has run out', () => {
    expect(unseenPayment({ ...sent, now: sent.expiresAt })).toBe('expired');
    expect(unseenPayment({ ...sent, sentAt: sent.expiresAt - 1, now: sent.expiresAt })).toBe('expired');
  });

  it('is left alone once it has been seen, or before the first answer', () => {
    for (const status of ['KNOWN_DEPOSIT_TX', 'PROCESSING', 'SUCCESS', 'REFUNDED', null] as const) {
      expect(unseenPayment({ ...sent, status, now: sent.expiresAt + 1 })).toBeNull();
    }
  });
});
