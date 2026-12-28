import { Fragment, useState } from 'react';
import type { Address } from 'viem';
import { PRACTICE_MET_FUND, PRACTICE_OPEN_FUND } from '../backend/practice';
import { ExternalLink, Link, Loading, Notice, Spinner, TxLink } from '../components';
import { chainDeployment } from '../config';
import { useApp, useAsync, useBackendVersion, useRelease } from '../hooks';
import { CHECKS, RULES } from '../lib/proofRules';
import { formatDateTime, formatUsd, shortHex, swapExplorer, zcashExplorer } from '../lib/format';
import type { PotSummary } from '../lib/pot';
import { href } from '../router';
import type { Deployment } from '../deployments';

function evidenceUrl(kind: Deployment['evidence'][number]['kind'], ref: string, txUrl: (h: `0x${string}`) => string | null): string | null {
  if (kind === 'bsc-tx') return txUrl(ref as `0x${string}`);
  if (kind === 'zcash-tx') return zcashExplorer.tx(ref);
  return swapExplorer(ref);
}

/** Lets a long test name wrap after an underscore instead of in the middle of a word. */
const breakable = (name: string) =>
  name.split('_').map((part, i) => (
    <Fragment key={i}>
      {i > 0 && (
        <>
          _<wbr />
        </>
      )}
      {part}
    </Fragment>
  ));

function Payout({ pot, onReleased }: { pot: PotSummary; onReleased: () => void }) {
  const { backend } = useApp();
  const { release, releasing, result } = useRelease(backend, pot.address, onReleased);
  const payeeUrl = backend.addressUrl(pot.payee);
  return (
    <li>
      <div>
        <h3>
          <Link to={{ page: 'pot', pot: pot.address }}>{pot.title}</Link>
        </h3>
        <p>
          {formatUsd(pot.raised)} to {payeeUrl ? <ExternalLink href={payeeUrl}>{shortHex(pot.payee)}</ExternalLink> : <code>{shortHex(pot.payee)}</code>}
        </p>
      </div>
      <div className="payout-action" role="status">
        {result && 'hash' in result ? (
          <>
            <span className="status status-released">Paid out</span>
            <TxLink backend={backend} hash={result.hash} />
          </>
        ) : (
          <button className="button button-primary" onClick={() => void release()} disabled={releasing}>
            {releasing ? <Spinner label="Sending…" /> : 'Release'}
            <span className="visually-hidden"> {pot.title}</span>
          </button>
        )}
        {result && 'error' in result && <p>{result.error}</p>}
      </div>
    </li>
  );
}

/** Funds that met their goal and wait to be paid out: one real transaction any visitor can make without a wallet. */
function ReadyToPayOut() {
  const { backend } = useApp();
  const version = useBackendVersion(backend);
  // A fund released here stays in the list, so its transaction can still be opened.
  const [released, setReleased] = useState<Address[]>([]);
  const pots = useAsync(async () => {
    const featured = await backend.featuredPots();
    const read = await Promise.allSettled(featured.map((f) => backend.pot(f.address)));
    if (featured.length > 0 && read.every((r) => r.status === 'rejected')) throw new Error('The funds couldn’t be read from the network.');
    return read.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  }, [backend, version]);
  const ready = pots.data?.filter((p) => p.status === 'goalMet' || released.includes(p.address));

  return (
    <section className="split" id="payout" aria-labelledby="payout-title">
      <header>
        <h2 id="payout-title">Release a payout yourself</h2>
        <p>
          Once a goal is met, anyone can send the money on. You need no wallet and pay no fee: our relayer covers it, and the
          contract can only pay the payee who signed.
        </p>
      </header>
      {pots.loading && !pots.data ? (
        <Loading />
      ) : pots.error && !pots.data ? (
        <Notice tone="error">
          {pots.error.message}{' '}
          <button className="button button-small" onClick={pots.reload}>
            Try again
          </button>
        </Notice>
      ) : ready && ready.length > 0 ? (
        <ul className="payouts">
          {ready.map((p) => (
            <Payout key={p.address} pot={p} onReleased={() => setReleased((r) => [...r, p.address])} />
          ))}
        </ul>
      ) : (
        <p className="empty">
          {pots.data?.length ? 'No fund is waiting to be paid out right now. Each one pays out once.' : 'No live fund is waiting yet.'}{' '}
          <a href={href({ page: 'pot', pot: PRACTICE_MET_FUND }, true)}>Release one with practice money</a>
        </p>
      )}
    </section>
  );
}

export function Proof() {
  const { backend, practice } = useApp();
  const deployment = chainDeployment();
  const live = practice ? undefined : deployment?.pots[0]?.address;
  const cheatLink = href({ page: 'pot', pot: live ?? PRACTICE_OPEN_FUND, cheat: true }, !live);

  return (
    <article>
      <h1>Proof</h1>
      <p className="lede">
        Everything this site claims about the live contracts, with a link you can check yourself. Each line points at BNB
        Chain, the Zcash chain or the swap service’s public explorer.
      </p>

      {!deployment ? (
        <Notice title="Not deployed to BNB Chain yet">
          The contracts are finished and tested, including against real USDT on a copy of BNB Chain, but they aren’t live on
          mainnet yet. Until then, <a href="#/practice">try the whole flow with practice money</a>.
        </Notice>
      ) : (
        <div className="proof-sections">
          <section className="split" aria-labelledby="contracts">
            <header>
              <h2 id="contracts">Contracts</h2>
              <p>On {backend.networkLabel}. They have no owner and can’t be upgraded.</p>
            </header>
            <dl className="terms">
              {(
                [
                  ['Fund factory', deployment.factory],
                  ['Fund contract', deployment.potImplementation],
                  ['One-time address contract', deployment.forwarderImplementation],
                  ['Token (USDT)', deployment.token],
                ] as const
              ).map(([label, address]) => {
                const url = backend.addressUrl(address);
                return (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>
                      <code>{address}</code> {url && <ExternalLink href={url}>BscScan</ExternalLink>}
                    </dd>
                  </div>
                );
              })}
              <div>
                <dt>Deployed</dt>
                <dd>
                  {formatDateTime(Math.floor(new Date(deployment.deployedAt).getTime() / 1000))} in block {deployment.deployBlock}.{' '}
                  {backend.txUrl(deployment.deployTx) && <ExternalLink href={backend.txUrl(deployment.deployTx)!}>Deployment transaction</ExternalLink>}
                </dd>
              </div>
              <div>
                <dt>Source code</dt>
                <dd>
                  {!deployment.verifiedOn?.length && 'Not verified yet'}
                  {deployment.verifiedOn?.includes('sourcify') && (
                    <ExternalLink href={`https://repo.sourcify.dev/${deployment.chainId}/${deployment.factory}`}>Verified on Sourcify</ExternalLink>
                  )}{' '}
                  {deployment.verifiedOn?.includes('bscscan') && backend.addressUrl(deployment.factory) && (
                    <ExternalLink href={`${backend.addressUrl(deployment.factory)}#code`}>Verified on BscScan</ExternalLink>
                  )}
                </dd>
              </div>
            </dl>
          </section>

          <section className="split" aria-labelledby="live-funds">
            <header>
              <h2 id="live-funds">Funds</h2>
            </header>
            {deployment.pots.length === 0 ? (
              <p className="empty">No funds yet.</p>
            ) : (
              <ul className="plain-list">
                {deployment.pots.map((p) => (
                  <li key={p.address}>
                    <Link to={{ page: 'pot', pot: p.address }}>{p.label}</Link>
                    {p.story && <span className="muted">. {p.story}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="split" aria-labelledby="evidence">
            <header>
              <h2 id="evidence">Real transactions</h2>
            </header>
            {deployment.evidence.length === 0 ? (
              <p className="empty">None recorded yet.</p>
            ) : (
              <ul className="plain-list">
                {deployment.evidence.map((e) => {
                  const url = evidenceUrl(e.kind, e.ref, backend.txUrl);
                  return (
                    <li key={`${e.kind}-${e.ref}`}>
                      {url ? <ExternalLink href={url}>{e.label}</ExternalLink> : e.label}
                      {e.note && <span className="muted">. {e.note}</span>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}

      <div className="proof-sections">
        <ReadyToPayOut />

        <section className="split" aria-labelledby="rules">
          <header>
            <h2 id="rules">Rules the contracts enforce</h2>
            <p>Each rule names a test that fails if the rule is ever broken.</p>
            <p>
              <a href={cheatLink}>{live ? 'Try to cheat a live fund' : 'Try to cheat a practice fund'}</a>
            </p>
          </header>
          <table className="rules stack">
            <thead>
              <tr>
                <th scope="col">Rule</th>
                <th scope="col">Test</th>
              </tr>
            </thead>
            <tbody>
              {RULES.map(({ rule, tests }) => (
                <tr key={rule}>
                  <th scope="row">{rule}</th>
                  <td>
                    {tests.map((t) => (
                      <code key={t}>{breakable(t)}</code>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="split" aria-labelledby="checks">
          <header>
            <h2 id="checks">How they’re checked</h2>
            <p>These are our own tests, not an audit. Funds are capped at $100 while that is true.</p>
          </header>
          <dl className="limits">
            {CHECKS.map(({ what, how }) => (
              <div key={what}>
                <dt>{what}</dt>
                <dd>{how}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </article>
  );
}

export function NotFound() {
  return (
    <section className="not-found">
      <h1>Nothing here</h1>
      <p className="lede">The link may be cut short. Fund links end in a 40-character address.</p>
      <div className="actions">
        <Link to={{ page: 'home' }} className="button">
          Go to the start
        </Link>
      </div>
    </section>
  );
}
