import { type ReactNode, type Ref, useEffect, useId, useState } from 'react';
import QRCode from 'qrcode';
import type { Address, Hex } from 'viem';
import type { Backend } from './backend/types';
import { Seal, Strip } from './engraving';
import { useApp } from './hooks';
import { balances } from './lib/chart';
import { formatDate, formatDateTime, formatUsd, shortHex } from './lib/format';
import { type LedgerLine, type PotStatus, isSpeck } from './lib/pot';
import { checkReceiveAddress, type AddressCheck } from './lib/zcash';
import { type Route, href } from './router';
import { REPO_URL, slipStore } from './config';
import { type Slip, encodeSlip, slipAddress } from './lib/slip';

export function Link({ to, children, className, current }: { to: Route; children: ReactNode; className?: string; current?: boolean }) {
  const { practice } = useApp();
  return (
    <a href={href(to, practice)} className={className} aria-current={current ? 'page' : undefined}>
      {children}
    </a>
  );
}

export function ExternalLink({ href: url, children }: { href: string; children: ReactNode }) {
  return (
    <a href={url} target="_blank" rel="noreferrer noopener">
      {children}
      <span aria-hidden="true"> ↗</span>
      <span className="visually-hidden"> (opens in a new tab)</span>
    </a>
  );
}

export function TxLink({ backend, hash, label = 'View transaction' }: { backend: Backend; hash: Hex | null | undefined; label?: string }) {
  if (!hash) return backend.mode === 'practice' ? <span className="muted">Practice transaction (no explorer)</span> : null;
  const url = backend.txUrl(hash);
  return url ? <ExternalLink href={url}>{label}</ExternalLink> : <code title={hash}>{shortHex(hash, 6)}</code>;
}

/** A tally: it counts, and it never says whom. Also in public/favicon.svg and scripts/make-og-image.ts. */
export function Mark() {
  return (
    <svg className="mark" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.75" aria-hidden="true">
      <path d="M7 5v22M13 5v22M19 5v22M25 5v22M2 23 30 9" />
    </svg>
  );
}

function startOver(backend: Backend) {
  if (!window.confirm('Start practice over? This resets the practice funds and forgets your practice slips.')) return;
  for (const r of slipStore.list()) if (r.slip.chainId === backend.chainId) slipStore.forget(slipAddress(r.slip));
  backend.practice?.reset();
  window.location.hash = '#/practice';
}

export function Layout({ page, children }: { page: Route['page']; children: ReactNode }) {
  const { practice, backend } = useApp();
  return (
    <>
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          // The hash is the router's; jump to the content without changing it.
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        Skip to content
      </a>
      {practice && (
        <div className="practice-band" role="note">
          <div className="container">
            <p>
              <strong>Practice money.</strong> Nothing here is real.
            </p>
            <div className="practice-links">
              <button type="button" className="link-button" onClick={() => startOver(backend)}>
                Start over
              </button>
              <a href="#/">Leave practice</a>
            </div>
          </div>
        </div>
      )}
      {backend.mode === 'local' && (
        <div className="practice-band" role="note">
          <div className="container">
            <p>
              <strong>Local test chain.</strong> No money here is real.
            </p>
          </div>
        </div>
      )}
      <header className="masthead">
        <div className="container masthead-row">
          <Link to={{ page: 'home' }} className="brand">
            <Mark />
            <span>Enough of Us</span>
          </Link>
          <nav aria-label="Main">
            <Link to={{ page: 'create' }} current={page === 'create'}>
              Open a fund
            </Link>
            <Link to={{ page: 'slips' }} current={page === 'slips'}>
              My slips
            </Link>
            {!practice && (
              <Link to={{ page: 'proof' }} current={page === 'proof'}>
                Proof
              </Link>
            )}
            {!practice && backend.mode === 'live' && (
              <a href="#/practice" className="nav-practice">
                Practice
              </a>
            )}
          </nav>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <footer className="colophon">
        <div className="container">
          <div className="colophon-brand">
            <p className="brand">
              <Mark />
              <span>Enough of Us</span>
            </p>
            <p>Funds that pay one signed payee or refund everyone, and never learn who paid.</p>
          </div>
          <div>
            <h2>Use it</h2>
            <ul>
              <li>
                <a href={href({ page: 'home' }, practice)}>Funds</a>
              </li>
              <li>
                <Link to={{ page: 'create' }}>Open a fund</Link>
              </li>
              <li>
                <Link to={{ page: 'slips' }}>My return slips</Link>
              </li>
              <li>
                <a href="#/practice">Practice money</a>
              </li>
            </ul>
          </div>
          <div>
            <h2>Check it</h2>
            <ul>
              <li>
                <a href="#/proof">Contracts and proof</a>
              </li>
              {REPO_URL && (
                <li>
                  <ExternalLink href={REPO_URL}>Source code</ExternalLink>
                </li>
              )}
            </ul>
          </div>
          <div>
            <h2>Know before you use it</h2>
            <p>The contracts are unaudited, so no goal can be over $100.</p>
            <p>
              No accounts, cookies or analytics.{' '}
              {backend.mode === 'practice'
                ? 'With practice money, nothing leaves your browser.'
                : 'This page talks only to BNB Chain, NEAR Intents and, to relay transactions, its own server.'}
            </p>
          </div>
          <p className="colophon-end">Built for the BNB Chain Privacy Hackathon, 2026</p>
        </div>
      </footer>
    </>
  );
}

const STATUS_TEXT: Record<PotStatus, string> = {
  open: 'Open',
  goalMet: 'Goal met',
  released: 'Paid out',
  failed: 'Goal missed, refunds open',
};

export function StatusLabel({ status, refunded = false }: { status: PotStatus; refunded?: boolean }) {
  return <span className={`status status-${status}`}>{refunded ? 'Goal missed, all refunded' : STATUS_TEXT[status]}</span>;
}

/**
 * Progress as a tally: one mark for each contribution, as wide as its amount. It counts them without naming them.
 * Without `lines` it shows a single mark for the total.
 */
export function Tally({ raised, goal, lines }: { raised: bigint; goal: bigint; lines?: LedgerLine[] | undefined }) {
  const whole = raised > goal ? raised : goal;
  const share = (amount: bigint) => (whole === 0n ? 0 : Number((amount * 10_000n) / whole) / 100);
  const marks = lines?.filter((l) => l.kind === 'contribution' && !isSpeck(l)).map((l) => l.amount) ?? [];
  const percent = goal === 0n ? 0 : Math.min(100, Number((raised * 100n) / goal));
  return (
    <div className="tally" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="Share of the goal raised">
      {(marks.length > 0 ? marks : raised > 0n ? [raised] : []).map((amount, i) => (
        <span key={i} style={{ width: `${share(amount)}%` }} />
      ))}
    </div>
  );
}

const KIND_TEXT: Record<LedgerLine['kind'], string> = {
  contribution: 'Contribution',
  late: 'Late payment, refundable',
  refund: 'Refund',
  release: 'Paid to the payee',
};

/** Money leaving the fund is shown with a minus sign, as on any statement. */
const signedUsd = (line: LedgerLine) => `${line.kind === 'refund' || line.kind === 'release' ? '−' : ''}${formatUsd(line.amount)}`;

/**
 * The fund's public ledger, set as a statement of account. Contributors' names are a blank line on every row by design:
 * the contract never learns who paid. The payee is the one party the contract does know. `latest` shows only the newest
 * entries, without a running balance; `held` adds the closing balance.
 */
export function Ledger({ lines, latest, held, payee }: { lines: LedgerLine[]; latest?: number; held?: bigint; payee: Address }) {
  const after = balances(lines);
  const listed = lines.map((line, i) => ({ line, balance: after[i]!, number: i + 1 })).filter(({ line }) => !isSpeck(line));
  if (listed.length === 0) return <p className="empty">No contributions yet. The first one won’t carry a name either.</p>;
  const specks = lines.length - listed.length;
  const rows = listed.reverse().slice(0, latest);
  return (
    <>
      <table className={latest ? 'ledger ledger-latest' : 'ledger'}>
        <caption className="visually-hidden">{latest ? 'The latest movements of money in this fund' : 'Every movement of money in this fund'}, newest first</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Entry</th>
            <th scope="col" className="name">
              Name
            </th>
            <th scope="col" className="num">
              Amount
            </th>
            {!latest && (
              <th scope="col" className="num balance">
                Balance
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ line, balance, number }) => (
            <tr key={number} className={`ledger-${line.kind}`}>
              <td>{latest ? formatDate(line.time) : formatDateTime(line.time)}</td>
              <td>{KIND_TEXT[line.kind]}</td>
              <td className="name">
                {line.kind === 'release' ? (
                  <code>{shortHex(payee)}</code>
                ) : (
                  <>
                    <span className="unsigned" aria-hidden="true" />
                    <span className="visually-hidden">Not recorded</span>
                  </>
                )}
              </td>
              <td className="num">{signedUsd(line)}</td>
              {!latest && <td className="num balance">{formatUsd(balance)}</td>}
            </tr>
          ))}
        </tbody>
        {held !== undefined && (
          <tfoot>
            <tr>
              <th scope="row" colSpan={3}>
                Held by the fund now
              </th>
              {!latest && <td className="balance" />}
              <td className="num">{formatUsd(held)}</td>
            </tr>
          </tfoot>
        )}
      </table>
      {specks > 0 && !latest && (
        <p className="footnote">
          {specks} payment{specks === 1 ? '' : 's'} of less than $1 {specks === 1 ? 'is' : 'are'} not listed.
        </p>
      )}
    </>
  );
}

const IN_WORDS: Record<number, string> = { 5: 'Five dollars', 10: 'Ten dollars', 25: 'Twenty-five dollars' };

/**
 * A return slip, set as the bearer document it is: whoever holds it can claim the refund. The engraving is drawn from
 * the slip's public address, so the same slip looks the same everywhere it appears. A `fresh` slip draws itself, and prints
 * with its secret as a QR code: nobody can retype it from paper. A `spent` slip has nothing left to claim, and says why.
 */
export function SlipDocument({
  slip,
  fund,
  heading,
  fresh = false,
  spent,
  children,
}: {
  slip: Slip;
  fund: ReactNode;
  heading?: ReactNode;
  fresh?: boolean;
  spent?: 'refunded' | 'paid' | undefined;
  children?: ReactNode;
}) {
  const address = slipAddress(slip);
  const amount = IN_WORDS[slip.tierUsd] ?? `$${slip.tierUsd}`;
  return (
    <div className={spent ? 'slip slip-spent' : 'slip'}>
      <div className="slip-stub">
        <Seal address={address} size={132} draw={fresh} />
        <p>
          <span>Slip</span> <code>{shortHex(address)}</code>
        </p>
        {fresh && (
          <div className="slip-qr print-only">
            <QrCode value={encodeSlip(slip)} label="This slip’s secret code, to scan" />
            <p>Scan for the secret code, then paste it in My slips.</p>
          </div>
        )}
      </div>
      <div className="slip-body">
        <Strip address={address} className="slip-edge" />
        <div className="slip-head">
          {heading ?? <p className="slip-title">Return slip</p>}
          <p className="slip-amount">${slip.tierUsd}.00</p>
        </div>
        <p className="slip-words">
          {spent === 'refunded'
            ? `${amount}, refunded. This slip is used up.`
            : spent === 'paid'
              ? `${amount}, paid to the payee because the goal was met. This slip has nothing to claim.`
              : `${amount}, refundable to whoever holds this slip if the goal is missed.`}
        </p>
        <dl className="slip-facts">
          <div>
            <dt>Fund</dt>
            <dd>{fund}</dd>
          </div>
          <div>
            <dt>Made</dt>
            <dd>{formatDateTime(slip.createdAt)}</dd>
          </div>
          <div>
            <dt>Made out to</dt>
            <dd>Nobody by name</dd>
          </div>
        </dl>
        {children}
      </div>
    </div>
  );
}

/** The slip's secret. Hidden until asked for, so it doesn't end up in a screenshot; a printed copy always shows it. */
export function SlipSecret({ slip }: { slip: Slip }) {
  const [shown, setShown] = useState(false);
  const text = encodeSlip(slip);
  return (
    <div className="slip-secret">
      <p>
        <span>Secret code</span>
        <button type="button" className="link-button" aria-expanded={shown} onClick={() => setShown(!shown)}>
          {shown ? 'Hide' : 'Show'}
        </button>
      </p>
      <code className={shown ? 'print-hidden' : 'print-hidden slip-masked'}>{shown ? text : `${text.slice(0, 5)}${'•'.repeat(16)}${text.slice(-4)}`}</code>
      <code className="print-only">{text}</code>
    </div>
  );
}

export function Notice({ tone = 'info', title, children }: { tone?: 'info' | 'warn' | 'error' | 'success'; title?: string; children: ReactNode }) {
  return (
    <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {title && <strong className="notice-title">{title}</strong>}
      <div>{children}</div>
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <span className="spinner-wrap" role="status">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="loading">
      <Spinner label={label} />
    </div>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="button button-small"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

export function QrCode({ value, label }: { value: string; label: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(value, { margin: 1, width: 480, errorCorrectionLevel: 'M' }).then(
      (data) => !cancelled && setUrl(data),
      () => !cancelled && setUrl(undefined),
    );
    return () => {
      cancelled = true;
    };
  }, [value]);
  return url ? <img className="qr" src={url} width={240} height={240} alt={label} /> : <div className="qr qr-placeholder" />;
}

/** A Zcash address input that checks the address locally as it's typed. */
export function ZcashAddressField({
  label,
  hint,
  value,
  onChange,
  avoid,
}: {
  label: string;
  hint: ReactNode;
  value: string;
  onChange: (value: string, check: AddressCheck) => void;
  /** An address the contributor already used: reusing it would link the two payments. */
  avoid?: string | undefined;
}) {
  const id = useId();
  let check = checkReceiveAddress(value);
  if (avoid && value.trim() && value.trim() === avoid.trim()) {
    check = { ...check, level: 'error', message: 'You already used this address for this contribution. Use a new one so the two can’t be linked.' };
  }
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <p className="hint" id={`${id}-hint`}>
        {hint}
      </p>
      <textarea
        id={id}
        className="code-input"
        rows={3}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        aria-describedby={`${id}-hint ${id}-check`}
        aria-invalid={value.trim() !== '' && check.level === 'error'}
        value={value}
        placeholder="u1…"
        onChange={(e) => {
          const next = e.target.value;
          const c = checkReceiveAddress(next);
          onChange(next, avoid && next.trim() === avoid.trim() ? { ...c, level: 'error' } : c);
        }}
      />
      {value.trim() !== '' && (
        <p id={`${id}-check`} className={`check check-${check.level}`} aria-live="polite">
          {check.message}
        </p>
      )}
      <details className="how-to">
        <summary>How to make a new address in Noir Wallet</summary>
        <ol>
          <li>Press your account name at the top, then ⋯ beside the account you’re using.</li>
          <li>Open Account details, then Zcash settings.</li>
          <li>Press Generate new shielded address, and copy the one that starts with u1.</li>
        </ol>
      </details>
    </div>
  );
}

/** Scrolls to a section of the current page. A plain #id link would be read as a route. */
export function ScrollButton({ target, children }: { target: string; children: ReactNode }) {
  return (
    <button
      type="button"
      className="button"
      onClick={() => {
        const el = document.getElementById(target);
        if (!el) return;
        el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        el.focus({ preventScroll: true });
      }}
    >
      {children}
    </button>
  );
}

/** The heading of one step in a flow: where it sits among the steps, then what this one asks. */
export function StepHead({ step, steps, title, headingRef }: { step: number; steps: readonly string[]; title: string; headingRef?: Ref<HTMLHeadingElement> }) {
  return (
    <header className="step-head">
      <p className="visually-hidden">
        Step {step + 1} of {steps.length}
      </p>
      <ol className="steps" aria-hidden="true">
        {steps.map((name, i) => (
          <li key={name} className={i < step ? 'done' : i === step ? 'current' : undefined}>
            <span>{i + 1}</span> {name}
          </li>
        ))}
      </ol>
      <h1 ref={headingRef} tabIndex={-1}>
        {title}
      </h1>
    </header>
  );
}

/** Events in order; `at` is the index of the one happening now, and everything before it is done. */
export function Timeline({ events, at }: { events: string[]; at: number }) {
  return (
    <ol className="timeline">
      {events.map((event, i) => (
        <li key={event} className={i < at ? 'done' : i === at ? 'current' : undefined}>
          {event}
          <span className="visually-hidden">{i < at ? ' (done)' : i === at ? ' (happening now)' : ' (still to come)'}</span>
        </li>
      ))}
    </ol>
  );
}
