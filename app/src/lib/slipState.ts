/**
 * What a return slip is worth right now, in words, and what its holder should do next.
 *
 * It reads only what the fund's contract, the swap service and this browser can say, so a slip opened after a crash, a
 * failed swap or a missed deadline gets the same answer as one that was watched the whole way.
 */
import { DUST, PAYMENT_OVERDUE_SECONDS } from './constants';
import { formatUsd } from './format';
import { type SwapStatus, describeSwapStatus, isFinalStatus } from './oneclick';
import type { PotStatus, SlipPosition } from './pot';

export interface SlipFacts {
  fund: PotStatus;
  position: SlipPosition;
  /** USDT at the slip's forwarder that isn't in the fund yet. */
  waiting: bigint;
  /** The payment on its way in. `expired`: its price has run out, so the deposit address must not be paid. */
  inbound?: { status: SwapStatus; expired: boolean };
  /** The latest refund. Its status is null when the swap service couldn't be asked. */
  refund?: { status: SwapStatus | null };
}

export interface SlipState {
  text: string;
  /** `sweep`: move what arrived into the fund. `refund`: take it back. `wait`: money is moving, so look again soon. */
  next: 'sweep' | 'refund' | 'wait' | null;
  /** Set once the slip can do nothing more. */
  spent?: 'refunded' | 'paid';
}

export function slipState({ fund, position, waiting, inbound, refund }: SlipFacts): SlipState {
  const refundFailed = refund?.status != null && refund.status !== 'SUCCESS' && isFinalStatus(refund.status);

  if (waiting >= DUST) {
    const amount = formatUsd(waiting);
    if (refundFailed) return { next: 'sweep', text: `${amount} came back from the swap service. Move it into the fund, then try the refund again.` };
    if (fund === 'open') return { next: 'sweep', text: `${amount} has arrived and is ready to go into the fund.` };
    return { next: 'sweep', text: `${amount} arrived too late to count. Move it into the fund, then you can take it back.` };
  }

  // The contract's word comes before the browser's: money it still owes was never refunded, whatever was sent.
  if (position.refundable >= DUST) {
    const owed = `${formatUsd(position.refundable)} is yours to take back.`;
    return { next: 'refund', text: refundFailed ? `The last refund didn’t go through. ${owed}` : owed };
  }

  if (refund) {
    if (refund.status === 'SUCCESS') return { next: null, spent: 'refunded', text: 'Refunded to your shielded address.' };
    if (refundFailed) return { next: 'wait', text: describeSwapStatus(refund.status!, 'out') };
    return { next: 'wait', text: 'Refund sent. Waiting for the swap back to ZEC.' };
  }

  if (position.credited >= DUST) {
    const amount = formatUsd(position.credited);
    if (fund === 'released') return { next: null, spent: 'paid', text: `${amount} went to the payee. The goal was met.` };
    return { next: null, text: `${amount} counted toward the goal.` };
  }

  if (inbound?.status === 'PENDING_DEPOSIT' && inbound.expired) {
    return { next: null, text: 'No payment arrived in time for this slip. Don’t send anything to its old payment address.' };
  }
  if (inbound?.status === 'PENDING_DEPOSIT') {
    return { next: 'wait', text: 'Waiting for your ZEC to arrive. If your wallet cancelled the payment, nothing left it, and you can contribute again.' };
  }
  if (inbound) {
    const failed = isFinalStatus(inbound.status) && inbound.status !== 'SUCCESS';
    return { next: failed ? null : 'wait', text: describeSwapStatus(inbound.status, 'in') };
  }
  return { next: null, text: 'No payment has arrived for this slip yet.' };
}

/**
 * What to tell someone whose payment hasn't been seen. Wallets drop payments that miss their moment, and the swap
 * service can't know, so waiting forever would be the wrong advice. Null while it's too early to say.
 */
export function unseenPayment(facts: { status: SwapStatus | null; sentAt: number; expiresAt: number; now: number }): 'overdue' | 'expired' | null {
  if (facts.status !== 'PENDING_DEPOSIT') return null;
  if (facts.now >= facts.expiresAt) return 'expired';
  return facts.now - facts.sentAt >= PAYMENT_OVERDUE_SECONDS ? 'overdue' : null;
}
