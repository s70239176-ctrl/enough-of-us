import { useEffect, useRef } from 'react';
import type { Address } from 'viem';
import { NotOurFundError } from '../backend/types';
import { CheatCheck } from '../CheatCheck';
import { ExternalLink, Ledger, Link, Loading, Notice, Spinner, StatusLabel, Tally, TxLink } from '../components';
import { slipStore } from '../config';
import { Seal, Strip } from '../engraving';
import { RaisedChart } from '../figures';
import { friendlyError, useApp, useAsync, useBackendVersion, useNow, useRelease } from '../hooks';
import { formatDateTime, formatTimeLeft, formatUsd, formatUsdShort, shortHex } from '../lib/format';
import { allRefunded, contributionWindow, isSpeck } from '../lib/pot';

export function PotPage({ address, cheat = false }: { address: Address; cheat?: boolean }) {
  const { backend, practice } = useApp();
  const version = useBackendVersion(backend);
  const now = useNow(backend);
  const pot = useAsync(() => backend.pot(address), [backend, address, version]);
  const ledger = useAsync(
    () => (pot.data ? backend.ledger(address, pot.data.ledgerLength) : Promise.resolve([])),
    [backend, address, version, pot.data?.ledgerLength],
  );
  const { release, releasing, result: releaseResult } = useRelease(backend, address, pot.reload);
  const mySlips = slipStore.forPot(address, backend.chainId);
  const unrefunded = mySlips.filter((r) => !r.refund).length;

  // A link straight to the cheat check waits for the statement above it, or the page would shift after the jump.
  const cheatSection = useRef<HTMLElement>(null);
  const ready = pot.data !== undefined && ledger.data !== undefined && ledger.data.length === pot.data.ledgerLength;
  useEffect(() => {
    if (!cheat || !ready) return;
    // Focus alone would centre a section taller than the screen, hiding its heading.
    cheatSection.current?.scrollIntoView();
    cheatSection.current?.focus({ preventScroll: true });
  }, [cheat, ready]);

  if (pot.loading && !pot.data) return <Loading label="Reading the fund…" />;
  if (pot.error instanceof NotOurFundError) return <Notice tone="error" title="This isn’t one of our funds">{pot.error.message}</Notice>;
  if (pot.error && !pot.data) {
    return (
      <Notice tone="error" title="Couldn’t read this fund">
        {friendlyError(pot.error)} <button className="button button-small" onClick={pot.reload}>Try again</button>
      </Notice>
    );
  }
  const p = pot.data!;
  const window_ = contributionWindow(p, now);
  const paidAt = ledger.data?.find((l) => l.kind === 'release')?.time;
  const payeeUrl = backend.addressUrl(p.payee);
  const potUrl = backend.addressUrl(p.address);

  return (
    <article className="fund">
      <div className="with-panel">
        <header className="fund-head">
          <Seal address={address} size={116} draw />
          <div>
            <p className="fund-meta">
              <StatusLabel status={p.status} refunded={allRefunded(p)} />
              {backend.mode !== 'live' && <span>{practice ? 'Practice fund' : 'Local test fund'}</span>}
              {potUrl ? <ExternalLink href={potUrl}>{shortHex(address)}</ExternalLink> : <code>{shortHex(address)}</code>}
            </p>
            <h1>{p.title}</h1>
            {p.details && <p className="lede">{p.details}</p>}
          </div>
        </header>

        <div className="side">
          <aside className="panel" aria-label="Progress and what you can do">
            <p className="raised-figure">{formatUsdShort(p.raised)}</p>
            <p className="raised-of">raised of {formatUsdShort(p.goal)}</p>
            <Tally raised={p.raised} goal={p.goal} lines={ledger.data} />
            {p.status === 'open' && window_.open && (
              <div className="actions">
                <Link to={{ page: 'contribute', pot: address }} className="button button-primary button-wide">
                  Contribute
                </Link>
              </div>
            )}
            {p.status === 'open' && !window_.open && <Notice>{window_.reason}</Notice>}
            {p.status === 'goalMet' && (
              <>
                <p className="panel-note">Anyone can send the money on. It can only go to the payee, {shortHex(p.payee)}.</p>
                <div className="actions">
                  <button className="button button-primary button-wide" onClick={() => void release()} disabled={releasing}>
                    {releasing ? <Spinner label="Sending to the payee…" /> : `Release ${formatUsdShort(p.raised)} to the payee`}
                  </button>
                </div>
              </>
            )}
            {p.status === 'released' && (
              <Notice tone="success" title="Goal met and paid out">
                {formatUsd(p.raised)} went to the payee who signed the terms. Anything that arrives now can be taken back by its slip.
                {releaseResult && 'hash' in releaseResult && (
                  <>
                    {' '}
                    <TxLink backend={backend} hash={releaseResult.hash} />
                  </>
                )}
              </Notice>
            )}
            {p.status === 'failed' && (
              <>
                <p className="panel-note">
                  {allRefunded(p)
                    ? 'Every dollar this fund held has gone back to its contributors.'
                    : 'Everyone who contributed can take their money back with their return slip.'}
                </p>
                <div className="actions">
                  <Link to={{ page: 'slips' }} className="button button-primary button-wide">
                    {unrefunded > 0 ? `Take back mine (${unrefunded} slip${unrefunded === 1 ? '' : 's'} here)` : 'Open my slips'}
                  </Link>
                </div>
              </>
            )}
            {releaseResult && 'error' in releaseResult && <Notice tone="error">{releaseResult.error}</Notice>}
            <dl className="terms terms-end">
              <div>
                <dt>{paidAt ? 'Paid out' : p.status === 'failed' ? 'Closed' : 'Closes'}</dt>
                <dd>{paidAt ? formatDateTime(paidAt) : p.status === 'failed' ? formatDateTime(p.deadline) : formatTimeLeft(p.deadline, now)}</dd>
              </div>
              <div>
                <dt>Contributions</dt>
                <dd>{ledger.data?.filter((l) => l.kind === 'contribution' && !isSpeck(l)).length ?? p.contributionCount}</dd>
              </div>
              <div>
                <dt>Names recorded</dt>
                <dd>None</dd>
              </div>
              {p.refundedTotal > 0n && (
                <div>
                  <dt>Refunded</dt>
                  <dd>{formatUsd(p.refundedTotal)}</dd>
                </div>
              )}
            </dl>
            {mySlips.length > 0 && p.status !== 'failed' && (
              <p className="panel-note">
                You have {mySlips.length} return slip{mySlips.length === 1 ? '' : 's'} for this fund in this browser.{' '}
                <Link to={{ page: 'slips' }}>See {mySlips.length === 1 ? 'it' : 'them'}</Link>
              </p>
            )}
          </aside>

          {practice && backend.practice && (
            <section className="practice-controls" aria-labelledby="practice-title">
              <h2 id="practice-title">Practice controls</h2>
              {p.status === 'open' ? (
                <>
                  <p>
                    See both endings in seconds. These exist only with practice money. To see a payment fail, press Contribute:
                    the choices are on the payment step.
                  </p>
                  <div className="actions actions-tight">
                    <button className="button button-small" onClick={() => backend.practice!.fastForwardTo(address)}>
                      Fast-forward past the deadline
                    </button>
                    <button className="button button-small" onClick={() => void backend.practice!.fillGoal(address)}>
                      Others fill the rest of the goal
                    </button>
                  </div>
                </>
              ) : (
                <p>This fund has ended. To try the other ending, press “Start over” in the bar at the top.</p>
              )}
            </section>
          )}
        </div>

        <div className="main-column">
          <section aria-labelledby="ledger-title">
            <h2 id="ledger-title">Statement of account</h2>
            {ledger.data ? <Ledger lines={ledger.data} held={p.balance} payee={p.payee} /> : <Loading />}
            <p className="footnote">
              This is everything the fund knows. It records amounts and times and never learns who paid, so the Name column
              stays blank. It counts money, not people, and can’t tell if some of it is the payee’s own.
            </p>
          </section>

          {ledger.data && ledger.data.length > 0 && (
            <section aria-labelledby="chart-title">
              <h2 id="chart-title">Raised over time</h2>
              <RaisedChart pot={p} lines={ledger.data} now={now} />
            </section>
          )}

          <section aria-labelledby="terms-title" className="deed">
            <Strip address={address} height={16} />
            <div className="deed-body">
              <h2 id="terms-title">Terms the payee signed</h2>
              <p>
                If {formatUsd(p.goal)} is raised by the deadline, the fund pays all of it to the payee and to nobody else. If
                not, every contributor can take their money back. These terms can’t be changed by anyone, including us.
              </p>
              <dl className="terms">
                <div>
                  <dt>Goal</dt>
                  <dd>{formatUsd(p.goal)} in USDT</dd>
                </div>
                <div>
                  <dt>Opened</dt>
                  <dd>{formatDateTime(p.createdAt)}</dd>
                </div>
                <div>
                  <dt>Deadline</dt>
                  <dd>{formatDateTime(p.deadline)}. After a missed goal, refunds stay open for good.</dd>
                </div>
                {p.status === 'open' && (
                  <div>
                    <dt>Paying in</dt>
                    <dd>Only with the Contribute button. USDT sent straight to the fund’s own address can never be taken out.</dd>
                  </div>
                )}
              </dl>
              <div className="signature">
                <p className="signature-line">
                  {payeeUrl ? <ExternalLink href={payeeUrl}>{p.payee}</ExternalLink> : <code>{p.payee}</code>}
                </p>
                <p>The payee. The contract checked this signature before the fund could open.</p>
              </div>
            </div>
          </section>

          {/* A new status means new questions, so earlier answers are cleared. */}
          <CheatCheck key={p.status} pot={p} sectionRef={cheatSection} />
        </div>
      </div>
    </article>
  );
}
