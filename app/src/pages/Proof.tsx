import { Fragment } from 'react';
import { ExternalLink, Link, Notice } from '../components';
import { chainDeployment } from '../config';
import { useApp } from '../hooks';
import { CHECKS, RULES } from '../lib/proofRules';
import { formatDateTime, swapExplorer, zcashExplorer } from '../lib/format';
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

export function Proof() {
  const { backend } = useApp();
  const deployment = chainDeployment();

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
                <dd>{deployment.verified ? 'Verified on BscScan' : 'Not verified on BscScan yet'}</dd>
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
        <section className="split" aria-labelledby="rules">
          <header>
            <h2 id="rules">Rules the contracts enforce</h2>
            <p>Each rule names a test that fails if the rule is ever broken.</p>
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
