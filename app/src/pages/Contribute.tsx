import { useEffect, useMemo, useRef, useState } from 'react';
import type { Address, Hex } from 'viem';
import { NotOurFundError, type SwapQuote } from '../backend/types';
import { BreakIt } from '../BreakIt';
import { CopyButton, ExternalLink, Ledger, Link, Loading, Notice, QrCode, SlipDocument, SlipSecret, Spinner, StepHead, Tally, Timeline, TxLink, ZcashAddressField } from '../components';
import { slipStore, storageIsPersistent } from '../config';
import { Seal, Strip } from '../engraving';
import { friendlyError, useApp, useAsync, useInterval, useNow } from '../hooks';
import { DUST, TIERS_USD, type TierUsd } from '../lib/constants';
import { alignZec, formatDateTime, formatDuration, formatTimeLeft, formatUsd } from '../lib/format';
import { describeSwapStatus, isFinalStatus, type SwapStatus } from '../lib/oneclick';
import { type LedgerLine, contributionWindow } from '../lib/pot';
import { type Slip, encodeSlip, newSlip, slipAddress, slipFile } from '../lib/slip';
import { unseenPayment } from '../lib/slipState';
import { type AddressCheck, checkReceiveAddress } from '../lib/zcash';
import { SAMPLE_SHIELDED_ADDRESSES } from '../lib/sampleAddresses';
import { href } from '../router';
import { type NoirWallet, type ShieldedAccount, createNoirWallet, paymentRequestUri } from '../lib/zcashWallet';

const STEPS = ['Amount', 'Return address', 'Return slip', 'Payment', 'Receipt'] as const;
const TITLES = ['Choose an amount', 'Give a return address', 'Save your return slip', 'Pay from shielded ZEC', 'Payment on its way'];
const PAYMENT_EVENTS = ['Your ZEC payment is seen', 'NEAR Intents swaps it to USDT on BNB Chain', 'The fund counts it'];

/** What a practice visitor can break as they pay. */
type Breakage = 'swap' | 'page' | 'late';

/** Which of PAYMENT_EVENTS is happening now. */
function paymentStage(status: SwapStatus | null): number {
  if (status === 'KNOWN_DEPOSIT_TX' || status === 'PROCESSING') return 1;
  return status === 'SUCCESS' ? 2 : 0;
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function TierPicker({ value, onChange }: { value: TierUsd | null; onChange: (t: TierUsd) => void }) {
  const { backend } = useApp();
  const estimates = useAsync(() => Promise.all(TIERS_USD.map((t) => backend.estimateContribution(t))), [backend]);
  return (
    <fieldset>
      <legend className="visually-hidden">Amount</legend>
      <div className="tier-head" aria-hidden="true">
        <span>The fund receives</span>
        <span>You pay</span>
      </div>
      <div className="tiers">
        {TIERS_USD.map((tier, i) => {
          const e = estimates.data?.[i];
          return (
            <label key={tier} className={`tier ${value === tier ? 'selected' : ''}`}>
              <input type="radio" name="tier" value={tier} checked={value === tier} onChange={() => onChange(tier)} />
              <span className="tier-amount">${tier}</span>
              <span className="tier-zec">
                {e ? `${alignZec(e.amountFormatted)} ZEC` : estimates.error ? 'Price unavailable' : 'Pricing…'}
                {e?.usd && <small>about ${Number(e.usd).toFixed(2)}</small>}
              </span>
            </label>
          );
        })}
      </div>
      <p className="hint">
        Everyone pays one of three amounts, so yours looks like other people’s. The cost of the swap is already in the ZEC
        price. If a few cents go unused, the swap service keeps them when sending them back would cost more. The fund
        holds dollars, so if ZEC’s price moves, a refund brings back more or fewer ZEC than you paid.
      </p>
    </fieldset>
  );
}

/** What the contributor has agreed to so far, beside every step. */
function Summary({ fund, title, deadline, now, tier, quote, refundTo }: { fund: Address; title: string; deadline: number; now: number; tier: TierUsd | null; quote: SwapQuote | null; refundTo: string | null }) {
  const { backend } = useApp();
  const refund = useAsync(
    () => (tier ? backend.estimateRefund(BigInt(tier) * 10n ** 18n) : Promise.resolve(null)),
    [backend, tier],
  );
  const later = <span className="not-given">Not chosen yet</span>;
  return (
    <aside className="panel" aria-label="Your contribution so far">
      <h2>Your contribution</h2>
      <p className="panel-fund">
        <Seal address={fund} size={56} />
        <span>{title}</span>
      </p>
      <dl className="terms terms-end">
        <div>
          <dt>Closes</dt>
          <dd>{now < deadline ? formatTimeLeft(deadline, now) : formatDateTime(deadline)}</dd>
        </div>
        <div>
          <dt>It receives</dt>
          <dd>{tier ? `$${tier}.00` : later}</dd>
        </div>
        {quote && (
          <div>
            <dt>You pay</dt>
            <dd>{quote.amountInFormatted} ZEC</dd>
          </div>
        )}
        {tier && (
          <div>
            <dt>If refunded</dt>
            <dd>{refund.data ? `About $${refund.data.usd ? Number(refund.data.usd).toFixed(2) : '…'} in ZEC` : refund.error ? 'Price unavailable' : 'Pricing…'}</dd>
          </div>
        )}
        {refundTo && (
          <div>
            <dt>Unused ZEC to</dt>
            <dd>
              <code>
                {refundTo.slice(0, 10)}…{refundTo.slice(-6)}
              </code>
            </dd>
          </div>
        )}
        <div>
          <dt>Your name</dt>
          <dd>Never asked for</dd>
        </div>
      </dl>
    </aside>
  );
}

function NoirAccounts({ wallet, onPick }: { wallet: NoirWallet; onPick: (address: string) => void }) {
  const [accounts, setAccounts] = useState<ShieldedAccount[]>();
  const [error, setError] = useState<string>();
  return (
    <div className="noir">
      {!accounts && (
        <button
          type="button"
          className="button"
          onClick={async () => {
            setError(undefined);
            try {
              setAccounts(await wallet.connect());
            } catch (e) {
              setError(friendlyError(e));
            }
          }}
        >
          Choose from NoirWallet
        </button>
      )}
      {accounts && (
        <div>
          <p className="hint">Pick an account whose address you haven’t shared or used before.</p>
          <ul className="account-list">
            {accounts.map((a) => (
              <li key={a.shieldedAddress}>
                <button type="button" className="button button-small" onClick={() => onPick(a.shieldedAddress)}>
                  {a.label}: {a.shieldedAddress.slice(0, 10)}…{a.shieldedAddress.slice(-6)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && <p className="check check-error">{error}</p>}
    </div>
  );
}

export function Contribute({ pot: potAddress }: { pot: Address }) {
  const { backend } = useApp();
  const now = useNow(backend);
  const pot = useAsync(() => backend.pot(potAddress), [backend, potAddress]);
  const [step, setStep] = useState(0);
  const [tier, setTier] = useState<TierUsd | null>(null);
  const [refundTo, setRefundTo] = useState('');
  const [addressCheck, setAddressCheck] = useState<AddressCheck | null>(null);
  const [acceptWarn, setAcceptWarn] = useState(false);
  const [slip, setSlip] = useState<Slip | null>(null);
  const [savedSlip, setSavedSlip] = useState(false);
  const [quote, setQuote] = useState<SwapQuote | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<number | null>(null);
  const [swapStatus, setSwapStatus] = useState<SwapStatus | null>(null);
  const [counted, setCounted] = useState<{ hash: Hex | null; total: bigint; lines: LedgerLine[]; mine: LedgerLine | null } | null>(null);
  const sweeping = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef(0);

  // Each step is a page of its own: start at its heading, for eyes and for screen readers.
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    window.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  const noir = useMemo(() => (backend.paymentMethods.includes('noir') ? createNoirWallet() : null), [backend]);
  const noirInstalled = useAsync(() => (noir ? noir.isInstalled() : Promise.resolve(false)), [noir]);

  // Leaving mid-payment is safe: the slip and quote are saved. Warn only before the slip is saved.
  useEffect(() => {
    if (step !== 2 || savedSlip) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [step, savedSlip]);

  // When the visitor said they'd paid, to notice a payment that never shows up.
  const [sentAt, setSentAt] = useState<number | null>(null);
  useEffect(() => setSentAt(step === 4 ? backend.now() : null), [step, backend]);

  const slipAddr = slip ? slipAddress(slip) : null;
  const unseen =
    quote && sentAt !== null
      ? unseenPayment({ status: swapStatus, sentAt, expiresAt: Math.floor(Date.parse(quote.deadline) / 1000), now })
      : null;
  const paymentFailed = swapStatus !== null && swapStatus !== 'SUCCESS' && isFinalStatus(swapStatus);

  // Track the swap, then sweep it into the pot as soon as it lands.
  useInterval(
    async () => {
      if (!quote || !slipAddr || counted) return;
      try {
        const progress = await backend.swapStatus(quote.depositAddress);
        setSwapStatus(progress.status);
        slipStore.update(slipAddr, (r) => ({ ...r, forward: r.forward && { ...r.forward, status: progress.status } }));
        if (progress.status === 'SUCCESS' && !sweeping.current) {
          sweeping.current = true;
          const waiting = await backend.waiting(potAddress, slipAddr);
          let hash: Hex | null = null;
          if (waiting >= DUST) hash = await backend.sweep(potAddress, slipAddr);
          slipStore.update(slipAddr, (r) => ({ ...r, ...(hash ? { sweptTx: hash } : {}) }));
          const after = await backend.pot(potAddress);
          const lines = await backend.ledger(potAddress, after.ledgerLength).catch(() => []);
          // The ledger has no keys in it, so find this payment by its amount. Others may have paid since.
          const mine = [...lines].reverse().find((l) => l.amount === quote.amountOut && (l.kind === 'contribution' || l.kind === 'late'));
          setCounted({ hash, total: after.raised, lines, mine: mine ?? null });
          setStep(4);
        }
      } catch (e) {
        sweeping.current = false;
        setError(friendlyError(e));
      }
    },
    backend.mode === 'practice' ? 1000 : 5000,
    step === 4 && !counted && quote !== null && !paymentFailed,
  );

  if (pot.loading && !pot.data) return <Loading label="Reading the fund…" />;
  if (pot.error instanceof NotOurFundError) return <Notice tone="error" title="This isn’t one of our funds">{pot.error.message}</Notice>;
  if (pot.error || !pot.data) return <Notice tone="error">Couldn’t read this fund. {pot.error && friendlyError(pot.error)}</Notice>;
  const p = pot.data;
  const window_ = contributionWindow(p, now);
  const tooLate = counted?.mine?.kind === 'late';

  if (!window_.open && (step < 3 || (step === 3 && !quote && !busy))) {
    return (
      <>
        <h1>{p.title}</h1>
        <Notice>{window_.reason}</Notice>
        <div className="actions">
          <Link to={{ page: 'pot', pot: potAddress }} className="button">
            Back to the fund
          </Link>
        </div>
      </>
    );
  }

  async function getQuote(forSlip: Slip) {
    setBusy('Getting a price from the swap service…');
    setError(null);
    try {
      const q = await backend.quoteContribution({ pot: potAddress, slip: slipAddress(forSlip), tierUsd: tier!, refundTo });
      setQuote(q);
      slipStore.startSwap(slipAddress(forSlip), 'forward', { ...q, amountIn: q.amountIn.toString(), amountOut: q.amountOut.toString() });
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  async function payWithNoir(force = false) {
    if (!noir || !quote || !slipAddr) return;
    setError(null);
    if (!force) {
      const arrivedAt = await noir.recentArrival(Math.floor(Date.now() / 1000));
      if (arrivedAt !== null) {
        setRecent(arrivedAt);
        return;
      }
    }
    setRecent(null);
    setBusy('Approve the payment in NoirWallet…');
    try {
      const txid = await noir.pay(quote.depositAddress, quote.amountIn);
      slipStore.update(slipAddr, (r) => ({ ...r, forward: r.forward && { ...r.forward, zcashTxid: txid } }));
      setStep(4);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  /** Pays again with the same slip, at a new price. Nothing from the failed try reached the fund. */
  async function tryAgain() {
    setQuote(null);
    setSwapStatus(null);
    setStep(3);
    if (slip && window_.open) await getQuote(slip);
  }

  async function paySimulated(breakage?: Breakage) {
    if (!quote || !backend.simulatePayment) return;
    setError(null);
    setBusy('Paying…');
    try {
      if (breakage === 'swap') backend.practice?.failSwap(quote.depositAddress);
      await backend.simulatePayment(quote.depositAddress);
      if (breakage === 'late') backend.practice?.fastForwardTo(potAddress);
      if (breakage === 'page') {
        // A real reload, so nothing this page knew survives: only what the browser had already saved.
        window.location.hash = href({ page: 'slips' }, true);
        window.location.reload();
        return;
      }
      setStep(4);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  function chooseAddress(address: string) {
    setRefundTo(address);
    setAddressCheck(checkReceiveAddress(address));
    setAcceptWarn(false);
  }

  const addressOk = addressCheck && (addressCheck.level === 'ok' || (addressCheck.level === 'warn' && acceptWarn));
  let title: string = TITLES[step]!;
  if (counted) title = tooLate ? 'Your payment arrived after the deadline' : 'Your contribution is counted';
  else if (step === 4 && paymentFailed) title = 'Your payment didn’t go through';
  const minutesLeft = quote ? Math.max(0, Math.floor((new Date(quote.deadline).getTime() - Date.now()) / 60_000)) : 0;

  return (
    <article>
      <p className="crumb">
        <Link to={{ page: 'pot', pot: potAddress }}>Back to {p.title}</Link>
      </p>
      <StepHead step={step === 4 && paymentFailed ? 3 : step} steps={STEPS} title={title} headingRef={heading} />

      <div className="with-panel">
        <div className="main-column">
          <div className="step-body">
            {step === 0 && (
              <>
                <TierPicker value={tier} onChange={setTier} />
                <div className="actions">
                  <button className="button button-primary" disabled={!tier} onClick={() => setStep(1)}>
                    Continue
                  </button>
                </div>
              </>
            )}

            {step === 1 && (
              <>
                <ZcashAddressField
                  label="Your return address"
                  hint={
                    <>
                      If the swap returns any ZEC (a larger leftover, or everything if it fails), it goes here. The swap
                      service’s explorer shows this address publicly, so use a <strong>fresh shielded address</strong> you
                      haven’t shared. You’ll use another new one if you ever take a refund.
                    </>
                  }
                  value={refundTo}
                  onChange={(v, c) => {
                    setRefundTo(v);
                    setAddressCheck(c);
                    setAcceptWarn(false);
                  }}
                />
                {noir && noirInstalled.data && <NoirAccounts wallet={noir} onPick={chooseAddress} />}
                {backend.mode !== 'live' && (
                  <p className="hint">
                    {backend.mode === 'practice' ? 'Practice' : 'Local test'}: paste any address from your wallet, or{' '}
                    <button type="button" className="link-button" onClick={() => chooseAddress(SAMPLE_SHIELDED_ADDRESSES.contribution)}>
                      use a sample shielded address
                    </button>
                    .
                  </p>
                )}
                {addressCheck?.level === 'warn' && (
                  <label className="checkbox">
                    <input type="checkbox" checked={acceptWarn} onChange={(e) => setAcceptWarn(e.target.checked)} /> I understand, use it anyway
                  </label>
                )}
                <div className="actions">
                  <button
                    className="button button-primary"
                    disabled={!addressOk}
                    onClick={() => {
                      const fresh = slip ?? newSlip({ chainId: backend.chainId, pot: potAddress, tierUsd: tier!, now: backend.now() });
                      setSlip(fresh);
                      slipStore.save({ slip: fresh, backedUp: false });
                      setStep(2);
                    }}
                  >
                    Continue
                  </button>
                  <button className="button" onClick={() => setStep(0)}>
                    Back
                  </button>
                </div>
              </>
            )}

            {step === 2 && slip && (
              <>
                <p>
                  This slip is the only way to get your money back if the goal is missed. It isn’t linked to you, so nobody
                  can replace it, and anyone who has it can claim your refund. Keep it private.
                </p>
                {!storageIsPersistent && (
                  <Notice tone="warn" title="This browser won’t keep data after you close it">
                    Download the slip now.
                  </Notice>
                )}
                <SlipDocument slip={slip} fund={p.title} fresh>
                  <SlipSecret slip={slip} />
                  <div className="actions actions-tight print-hidden">
                    <button
                      type="button"
                      className="button button-small"
                      onClick={() => {
                        const f = slipFile(slip, p.title);
                        download(f.name, f.text);
                      }}
                    >
                      Download slip
                    </button>
                    <CopyButton text={encodeSlip(slip)} label="Copy slip" />
                    <button type="button" className="button button-small" onClick={() => window.print()}>
                      Print slip
                    </button>
                  </div>
                </SlipDocument>
                <label className="checkbox">
                  <input type="checkbox" checked={savedSlip} onChange={(e) => setSavedSlip(e.target.checked)} /> I’ve saved my
                  slip somewhere safe (it’s also kept in this browser)
                </label>
                <div className="actions">
                  <button
                    className="button button-primary"
                    disabled={!savedSlip || busy !== null}
                    onClick={async () => {
                      slipStore.update(slipAddress(slip), (r) => ({ ...r, backedUp: true }));
                      setStep(3);
                      await getQuote(slip);
                    }}
                  >
                    Continue to payment
                  </button>
                </div>
              </>
            )}

            {step === 3 && slip && (
              <>
                {busy && <Spinner label={busy} />}
                {!quote && !busy && error && (
                  <button className="button" onClick={() => void getQuote(slip)}>
                    Try again
                  </button>
                )}
                {quote && (
                  <>
                    <p className="muted">Send exactly</p>
                    <p className="pay-amount">{quote.amountInFormatted} ZEC</p>
                    <dl className="terms">
                      {quote.amountInUsd && (
                        <div>
                          <dt>Worth about</dt>
                          <dd>${Number(quote.amountInUsd).toFixed(2)}</dd>
                        </div>
                      )}
                      <div>
                        <dt>The fund receives</dt>
                        <dd>
                          Exactly ${tier}.00 in USDT{backend.mode === 'practice' ? ' (practice)' : ' on BNB Chain'}
                        </dd>
                      </div>
                      <div>
                        <dt>Pay within</dt>
                        <dd>{minutesLeft} minutes</dd>
                      </div>
                    </dl>
                    <p className="hint">
                      After that, don’t send anything to this address: the swap service says late payments may be lost. Come
                      back and get a new price instead.
                    </p>
                    {recent !== null && (
                      <Notice tone="warn" title="Your ZEC arrived recently">
                        ZEC arrived in your wallet {Math.max(1, Math.round((Date.now() / 1000 - recent) / 3600))} hour(s) ago.
                        Paying this soon after can let someone match the two by timing. Waiting a day is safer.
                        <div className="actions actions-tight">
                          <button className="button button-small" onClick={() => setRecent(null)}>
                            I’ll wait
                          </button>
                          <button className="button button-small" onClick={() => void payWithNoir(true)}>
                            Pay anyway
                          </button>
                        </div>
                      </Notice>
                    )}
                    {(backend.paymentMethods.includes('simulated') || (noir && noirInstalled.data)) && (
                      <div className="actions">
                        {backend.paymentMethods.includes('simulated') && (
                          <button className="button button-primary" onClick={() => void paySimulated()} disabled={busy !== null}>
                            {backend.mode === 'practice' ? `Pay ${quote.amountInFormatted} practice ZEC` : 'Simulate the ZEC payment (local test)'}
                          </button>
                        )}
                        {noir && noirInstalled.data && (
                          <button className="button button-primary" onClick={() => void payWithNoir()} disabled={busy !== null}>
                            Pay with NoirWallet (shielded)
                          </button>
                        )}
                      </div>
                    )}
                    {backend.practice && (
                      <BreakIt
                        heading="h2"
                        intro="Payments sometimes fail. Pick a failure and see where your money ends up."
                        disabled={busy !== null}
                        ways={[
                          {
                            label: 'Pay, and the swap fails',
                            outcome: 'Your ZEC goes back to your return address, and you can try again with the same slip.',
                            run: () => void paySimulated('swap'),
                          },
                          // Without lasting storage a reload would lose the practice fund itself, which proves nothing.
                          ...(storageIsPersistent
                            ? [
                                {
                                  label: 'Pay, then close the page',
                                  outcome: 'The site really reloads, so only what your browser saved is left. Finish from My slips.',
                                  run: () => void paySimulated('page'),
                                },
                              ]
                            : []),
                          {
                            label: 'Pay, but too late',
                            outcome: 'The deadline passes before the money lands. It can’t count, so you take it back.',
                            run: () => void paySimulated('late'),
                          },
                        ]}
                      />
                    )}
                    {backend.paymentMethods.includes('qr') && (
                      <details className="pay-other" open={!noirInstalled.data}>
                        <summary>{noirInstalled.data ? 'Or pay from any Zcash wallet' : 'Pay from any Zcash wallet'}</summary>
                        <p className="hint">Scan with your wallet, or copy the address and amount. Pay from your shielded balance.</p>
                        <QrCode value={paymentRequestUri(quote.depositAddress, quote.amountIn)} label="Zcash payment request" />
                        <dl className="terms copy-list">
                          <div>
                            <dt>Address</dt>
                            <dd>
                              <code>{quote.depositAddress}</code> <CopyButton text={quote.depositAddress} />
                            </dd>
                          </div>
                          <div>
                            <dt>Amount</dt>
                            <dd>
                              <span>
                                <code>{quote.amountInFormatted}</code> ZEC
                              </span>{' '}
                              <CopyButton text={quote.amountInFormatted} />
                            </dd>
                          </div>
                        </dl>
                        <div className="actions">
                          <button className="button" onClick={() => setStep(4)}>
                            I’ve sent it
                          </button>
                        </div>
                        {!noirInstalled.data && noir && (
                          <p className="hint">
                            Using NoirWallet? Install the <ExternalLink href="https://zknoir.com">browser extension</ExternalLink> and
                            reload to pay in one click.
                          </p>
                        )}
                      </details>
                    )}
                  </>
                )}
              </>
            )}

            {step === 4 && quote && (
              <div aria-live="polite">
                {!counted && paymentFailed && (
                  <>
                    <Notice tone="warn">{describeSwapStatus(swapStatus, 'in')}</Notice>
                    <p>
                      Nothing reached the fund, and your return slip hasn’t been used. You can pay again with the same slip, at
                      a new price.
                    </p>
                    <div className="actions">
                      <button className="button button-primary" onClick={() => void tryAgain()}>
                        Try again
                      </button>
                      <Link to={{ page: 'pot', pot: potAddress }} className="button">
                        Back to the fund
                      </Link>
                    </div>
                  </>
                )}
                {!counted && unseen && (
                  <Notice
                    tone="warn"
                    title={unseen === 'expired' ? 'This payment address has expired' : 'We can’t see your payment yet'}
                  >
                    {unseen === 'expired' && 'Don’t send anything to it now: the swap service says late payments may be lost. '}
                    Look at the payment in your wallet. If it says cancelled or failed, or isn’t there, your ZEC never left
                    and you can pay again with the same slip. If it’s still pending, wait: paying twice could take your money
                    twice.
                    <div className="actions actions-tight">
                      <button className="button button-small" onClick={() => void tryAgain()}>
                        It didn’t go through. Pay again
                      </button>
                    </div>
                  </Notice>
                )}
                {!counted && !paymentFailed && (
                  <>
                    <Spinner label={swapStatus ? describeSwapStatus(swapStatus, 'in') : 'Checking the swap…'} />
                    <Timeline events={PAYMENT_EVENTS} at={paymentStage(swapStatus)} />
                    <p className="hint">
                      This usually takes {formatDuration(quote.timeEstimate)}. Keep this page open and it finishes by itself. If
                      you close it, open <Link to={{ page: 'slips' }}>My slips</Link> before the fund’s deadline to finish: money
                      that isn’t in the fund by then doesn’t count toward the goal, though you can still take it back.
                    </p>
                  </>
                )}
                {counted && (
                  <>
                    {tooLate && (
                      <Notice tone="warn">
                        It doesn’t count toward the goal, and the fund can’t pay it to the payee. Take it back with your slip whenever you like.
                      </Notice>
                    )}
                    <section className="deed receipt" aria-labelledby="receipt-title">
                      {slipAddr && <Strip address={slipAddr} height={14} />}
                      <div className="deed-body">
                        <h2 id="receipt-title">{counted.mine ? 'Your line on the public statement' : 'The fund now'}</h2>
                        {counted.mine && <Ledger lines={[counted.mine]} latest={1} payee={p.payee} />}
                        <div className="sheet-total">
                          <p>
                            Raised <strong>{formatUsd(counted.total)}</strong>
                          </p>
                          <Tally raised={counted.total} goal={p.goal} lines={counted.lines} />
                          <p>Goal {formatUsd(p.goal)}</p>
                        </div>
                        <p className="sheet-foot">
                          {counted.mine && <span>This is all the fund recorded. Only your slip can connect it to you.</span>}
                          <TxLink backend={backend} hash={counted.hash} />
                        </p>
                      </div>
                    </section>
                    <div className="actions">
                      <Link to={{ page: 'pot', pot: potAddress }} className="button button-primary">
                        See the statement
                      </Link>
                      <Link to={{ page: 'slips' }} className="button">
                        My slips
                      </Link>
                    </div>
                  </>
                )}
              </div>
            )}

            {error && <Notice tone="error">{error}</Notice>}
          </div>
        </div>

        <Summary
          fund={potAddress}
          title={p.title}
          deadline={p.deadline}
          now={now}
          tier={tier}
          quote={quote}
          refundTo={step > 1 ? refundTo.trim() : null}
        />
      </div>
    </article>
  );
}
