import { useState } from 'react';
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { SwapQuote } from '../backend/types';
import { BreakIt } from '../BreakIt';
import { Link, Notice, SlipDocument, Spinner, StatusLabel, Timeline, TxLink, ZcashAddressField } from '../components';
import { slipStore, storageIsPersistent } from '../config';
import { friendlyError, useApp, useAsync, useBackendVersion, useInterval } from '../hooks';
import { DUST, REFUND_SIGNATURE_TTL_SECONDS } from '../lib/constants';
import { refundTypedData } from '../lib/eip712';
import { formatUsd } from '../lib/format';
import { describeSwapStatus, isFinalStatus, type SwapStatus } from '../lib/oneclick';
import { SlipError, type SlipRecord, decodeSlip, slipAddress } from '../lib/slip';
import { slipState } from '../lib/slipState';
import { SAMPLE_SHIELDED_ADDRESSES } from '../lib/sampleAddresses';
import { type AddressCheck, checkReceiveAddress } from '../lib/zcash';

const REFUND_EVENTS = ['The fund pays out your slip', 'NEAR Intents swaps it back to ZEC', 'It arrives at your shielded address'];

interface RefundFlowProps {
  record: SlipRecord;
  amount: bigint;
  /** Money moved: the fund paid out, or the swap that followed has ended. */
  onMoved: () => void;
  onRetry: () => void;
}

function RefundFlow({ record, amount, onMoved, onRetry }: RefundFlowProps) {
  const { backend } = useApp();
  const slip = record.slip;
  const address = slipAddress(slip);
  const [recipient, setRecipient] = useState('');
  const [check, setCheck] = useState<AddressCheck | null>(null);
  const [acceptWarn, setAcceptWarn] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ quote: SwapQuote; hash: Hex | null } | null>(null);
  const [status, setStatus] = useState<SwapStatus | null>(null);
  const estimate = useAsync(() => backend.estimateRefund(amount), [backend, amount]);

  useInterval(
    async () => {
      if (!sent) return;
      try {
        const progress = await backend.swapStatus(sent.quote.depositAddress);
        setStatus(progress.status);
        slipStore.update(address, (r) => ({ ...r, refund: r.refund && { ...r.refund, status: progress.status } }));
        if (isFinalStatus(progress.status)) onMoved();
      } catch (e) {
        setError(friendlyError(e));
      }
    },
    backend.mode === 'practice' ? 1000 : 5000,
    sent !== null && (status === null || !isFinalStatus(status)),
  );

  const ok = check && (check.level === 'ok' || (check.level === 'warn' && acceptWarn));

  async function send(breakSwap = false) {
    setError(null);
    try {
      setBusy('Getting a price for the swap back to ZEC…');
      const quote = await backend.quoteRefund({ pot: slip.pot, slip: address, amount, recipient: recipient.trim() });
      if (breakSwap) backend.practice?.failSwap(quote.depositAddress);
      const position = await backend.position(slip.pot, address);
      const quoteDeadline = Math.floor(new Date(quote.deadline).getTime() / 1000) - 600;
      const expiry = BigInt(Math.min(backend.now() + REFUND_SIGNATURE_TTL_SECONDS, backend.mode === 'practice' ? Infinity : quoteDeadline));
      const to = quote.depositAddress as Address;

      setBusy('Your slip is signing the refund…');
      const signature = await privateKeyToAccount(slip.key).signTypedData(
        refundTypedData({ slip: address, to, amount, nonce: position.nonce, expiry }, slip.pot, slip.chainId),
      );
      slipStore.startSwap(address, 'refund', { ...quote, amountIn: quote.amountIn.toString(), amountOut: quote.amountOut.toString(), expiry: Number(expiry) });

      setBusy('Sending the refund…');
      const hash = await backend.submitRefund({ pot: slip.pot, slip: address, to, amount, expiry, signature, depositAddress: quote.depositAddress });
      slipStore.update(address, (r) => ({ ...r, refund: r.refund && { ...r.refund, ...(hash ? { txHash: hash } : {}) } }));
      setSent({ quote, hash });
      onMoved();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  if (sent) {
    return (
      <div className="refund-flow" aria-live="polite">
        {status === 'SUCCESS' ? (
          <>
            <Timeline events={REFUND_EVENTS} at={REFUND_EVENTS.length} />
            <Notice tone="success" title="Refunded">
              About {sent.quote.amountOutFormatted} ZEC was sent to your shielded address.{' '}
              <TxLink backend={backend} hash={sent.hash} label="The fund’s refund transaction" />
            </Notice>
          </>
        ) : status && isFinalStatus(status) ? (
          <Notice tone="warn">
            {describeSwapStatus(status, 'out')}
            <div className="actions actions-tight">
              <button type="button" className="button button-small button-primary" onClick={onRetry}>
                Try again
              </button>
            </div>
          </Notice>
        ) : (
          <>
            <Timeline events={REFUND_EVENTS} at={1} />
            <Spinner label={status ? describeSwapStatus(status, 'out') : 'Refund sent. Waiting for the swap service…'} />{' '}
            <TxLink backend={backend} hash={sent.hash} label="The fund’s refund transaction" />
          </>
        )}
      </div>
    );
  }

  return (
    <div className="refund-flow">
      <ZcashAddressField
        label="Send my refund to"
        hint={
          <>
            A <strong>new</strong> shielded address you haven’t used anywhere, including for this contribution. The swap
            service’s explorer shows it publicly.
          </>
        }
        value={recipient}
        avoid={record.forward?.refundTo}
        onChange={(v, c) => {
          setRecipient(v);
          setCheck(c);
          setAcceptWarn(false);
        }}
      />
      {backend.mode !== 'live' && (
        <p className="hint">
          {backend.mode === 'practice' ? 'Practice' : 'Local test'}:{' '}
          <button
            type="button"
            className="link-button"
            onClick={() => {
              setRecipient(SAMPLE_SHIELDED_ADDRESSES.refund);
              setCheck(checkReceiveAddress(SAMPLE_SHIELDED_ADDRESSES.refund));
              setAcceptWarn(false);
            }}
          >
            use a second sample shielded address
          </button>
          .
        </p>
      )}
      {check?.level === 'warn' && (
        <label className="checkbox">
          <input type="checkbox" checked={acceptWarn} onChange={(e) => setAcceptWarn(e.target.checked)} /> I understand, use it anyway
        </label>
      )}
      <p className="hint">
        {formatUsd(amount)} leaves the fund.{' '}
        {estimate.data
          ? `About ${estimate.data.amountFormatted} ZEC${estimate.data.usd ? ` ($${Number(estimate.data.usd).toFixed(2)})` : ''} arrives, after swap costs. The fund held dollars, so it can be more or fewer ZEC than you paid.`
          : 'Pricing…'}{' '}
        Your slip signs this in your browser; you don’t need a wallet or any BNB.
      </p>
      <div className="actions">
        <button className="button button-primary" disabled={!ok || busy !== null} onClick={() => void send()}>
          {busy ? <Spinner label={busy} /> : 'Sign and send my refund'}
        </button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {backend.practice && (
        <BreakIt
          heading="h3"
          intro="A refund can hit trouble too."
          disabled={!ok || busy !== null}
          ways={[
            {
              label: 'Send, and the swap fails',
              outcome: 'The dollars go back to your slip, and you send the refund again.',
              run: () => void send(true),
            },
          ]}
        />
      )}
    </div>
  );
}

function SlipCard({ record: initial, onForget }: { record: SlipRecord; onForget: () => void }) {
  const { backend } = useApp();
  const version = useBackendVersion(backend);
  const address = slipAddress(initial.slip);
  const pot = initial.slip.pot;
  const [tick, setTick] = useState(0);
  const [action, setAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The amount being refunded, fixed when the refund form opens (the on-chain figure drops to 0 once it's sent). */
  const [refundAmount, setRefundAmount] = useState<bigint | null>(null);
  const [refundSent, setRefundSent] = useState(false);
  const data = useAsync(async () => {
    // The stored record changes as swaps progress; always read the latest.
    const record = slipStore.get(address) ?? initial;
    const [summary, position, waiting] = await Promise.all([
      backend.pot(pot),
      backend.position(pot, address),
      backend.waiting(pot, address),
    ]);
    let refundStatus = record.refund?.status ?? null;
    if (record.refund && !(refundStatus && isFinalStatus(refundStatus))) {
      const progress = await backend.swapStatus(record.refund.depositAddress).catch(() => null);
      if (progress) {
        refundStatus = progress.status;
        slipStore.update(address, (r) => ({ ...r, refund: r.refund && { ...r.refund, status: progress.status } }));
      }
    }
    const inbound =
      record.forward && !record.refund && position.credited + position.late + waiting < DUST
        ? await backend.swapStatus(record.forward.depositAddress).catch(() => null)
        : null;
    const state = slipState({
      fund: summary.status,
      position,
      waiting,
      ...(record.forward && inbound ? { inbound: { status: inbound.status, expired: Date.parse(record.forward.deadline) < Date.now() } } : {}),
      ...(record.refund ? { refund: { status: refundStatus } } : {}),
    });
    return { record, pot: summary, position, state };
  }, [backend, address, version, tick]);

  async function sweepNow() {
    setAction('Moving it into the fund…');
    setError(null);
    try {
      await backend.sweep(pot, address);
      setTick((t) => t + 1);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setAction(null);
    }
  }

  /** A failed swap leaves the money beside the fund. Puts it back in, ready to be refunded again. */
  async function returnToFund() {
    const arrived = await backend.waiting(pot, address).catch(() => 0n);
    if (arrived >= DUST) await sweepNow();
  }

  const d = data.data;
  const state = d?.state;
  // Money on the move finishes by itself, so a page reopened halfway through catches up without being asked.
  useInterval(() => setTick((t) => t + 1), backend.mode === 'practice' ? 1000 : 15_000, state?.next === 'wait' && refundAmount === null);

  return (
    <li>
      <SlipDocument
        slip={initial.slip}
        spent={state?.spent}
        heading={<h2 className="slip-title">Return slip</h2>}
        fund={
          <>
            <Link to={{ page: 'pot', pot }}>{d?.pot.title ?? 'Fund'}</Link>
            {d && <StatusLabel status={d.pot.status} />}
          </>
        }
      >
        {data.error && !d && <Notice tone="error">Couldn’t check this slip. {friendlyError(data.error)}</Notice>}
        {!refundSent && !state?.spent && (
          <p className="slip-state" aria-live="polite">
            {state?.text ?? 'Checking…'}
          </p>
        )}
        <div className="actions actions-tight">
          {state?.next === 'sweep' && !refundSent && (
            <button className="button button-small button-primary" onClick={() => void sweepNow()} disabled={action !== null}>
              {action ? <Spinner label={action} /> : 'Move it into the fund'}
            </button>
          )}
          {d && state?.next === 'refund' && refundAmount === null && (
            <button className="button button-small button-primary" onClick={() => setRefundAmount(d.position.refundable)}>
              Get my money back
            </button>
          )}
          <button className="button button-small" onClick={() => setTick((t) => t + 1)}>
            Check again
          </button>
          <button
            className="link-button"
            onClick={() => {
              if (window.confirm('Forget this slip in this browser? Without a copy, nobody can refund this contribution.')) onForget();
            }}
          >
            Forget this slip
          </button>
        </div>
        {refundAmount !== null && d && (
          <RefundFlow
            record={d.record}
            amount={refundAmount}
            onMoved={() => {
              setRefundSent(true);
              setTick((t) => t + 1);
            }}
            onRetry={() => {
              setRefundAmount(null);
              setRefundSent(false);
              setTick((t) => t + 1);
              void returnToFund();
            }}
          />
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </SlipDocument>
    </li>
  );
}

export function Slips() {
  const { backend, practice } = useApp();
  const [records, setRecords] = useState(() => slipStore.list().filter((r) => r.slip.chainId === backend.chainId));
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const refresh = () => setRecords(slipStore.list().filter((r) => r.slip.chainId === backend.chainId));

  function importSlip(text: string) {
    setImportError(null);
    try {
      const slip = decodeSlip(text);
      if (slip.chainId !== backend.chainId) {
        throw new SlipError(practice ? 'That slip is for real money. Leave practice to use it.' : 'That slip is not for this network (is it a practice slip?).');
      }
      const existing = slipStore.get(slipAddress(slip));
      slipStore.save(existing ? { ...existing, backedUp: true } : { slip, backedUp: true });
      setImportText('');
      refresh();
    } catch (e) {
      setImportError(e instanceof SlipError ? e.message : friendlyError(e));
    }
  }

  return (
    <>
      <h1>My return slips</h1>
      <p className="lede">
        Each slip can take its money back if its fund misses the goal. They’re kept in this browser and never sent to any
        server.
      </p>
      {backend.unavailableReason && <Notice>{backend.unavailableReason}</Notice>}
      {!storageIsPersistent && (
        <Notice tone="warn" title="This browser won’t keep slips after you close it">
          Keep your downloaded copies.
        </Notice>
      )}
      <div className="with-panel">
        <div className="main-column">
          {records.length === 0 ? (
            <p className="empty">
              No slips in this browser yet. <Link to={{ page: 'home' }}>Find a fund</Link>, or load a slip you saved.
            </p>
          ) : (
            <ul className="slips">
              {records.map((r) => (
                <SlipCard
                  key={slipAddress(r.slip)}
                  record={r}
                  onForget={() => {
                    slipStore.forget(slipAddress(r.slip));
                    refresh();
                  }}
                />
              ))}
            </ul>
          )}
        </div>

        <section className="panel" aria-labelledby="import-title">
          <h2 id="import-title">Load a saved slip</h2>
          <label htmlFor="slip-import">Paste the slip (it starts with EOU1), or open the file you downloaded.</label>
          <textarea id="slip-import" className="code-input" rows={4} spellCheck={false} value={importText} onChange={(e) => setImportText(e.target.value)} />
          <div className="actions actions-tight">
            <button className="button button-small" disabled={!importText.trim()} onClick={() => importSlip(importText)}>
              Load slip
            </button>
            <label className="button button-small file-button">
              Open slip file
              <input
                type="file"
                accept=".txt,text/plain"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const text = await file.text();
                  const line = text.split(/\r?\n/).find((l) => l.trim().startsWith('EOU1.')) ?? text;
                  importSlip(line);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
          {importError && <Notice tone="error">{importError}</Notice>}
        </section>
      </div>
    </>
  );
}
