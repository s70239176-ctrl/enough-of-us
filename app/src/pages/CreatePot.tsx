import { useState } from 'react';
import { type Address, type Hex, keccak256, stringToHex, toHex } from 'viem';
import { ExternalLink, Notice, Spinner, TxLink } from '../components';
import { CHAIN, RPC_URLS, chainDeployment, practiceMode } from '../config';
import { Seal, Strip } from '../engraving';
import { friendlyError, useApp } from '../hooks';
import { FUND_DURATIONS, MAX_GOAL_USD, MIN_GOAL_USD, USDT_DECIMALS } from '../lib/constants';
import type { PotParams } from '../lib/eip712';
import { formatDateTime, shortHex } from '../lib/format';
import { connectPayee, hasBrowserWallet, signAndCreatePot } from '../lib/payeeWallet';
import { navigate } from '../router';

const MAX_TITLE_BYTES = 80;
const MAX_DETAILS_BYTES = 600;
const bytes = (s: string) => new TextEncoder().encode(s).length;

function randomSalt(): Hex {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

export function CreatePot() {
  const { backend, practice } = useApp();
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [goal, setGoal] = useState('25');
  const [duration, setDuration] = useState<number>(FUND_DURATIONS[1].seconds);
  const [payee, setPayee] = useState<Address | null>(practice ? practiceMode().practice.payee.address : null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ pot: Address; hash: Hex | null } | null>(null);

  const goalNumber = Number(goal);
  const problems = [
    title.trim().length === 0 && 'Give the fund a title.',
    bytes(title) > MAX_TITLE_BYTES && `The title is too long (${bytes(title)}/${MAX_TITLE_BYTES} bytes).`,
    bytes(details) > MAX_DETAILS_BYTES && `The description is too long (${bytes(details)}/${MAX_DETAILS_BYTES} bytes).`,
    (!Number.isInteger(goalNumber) || goalNumber < MIN_GOAL_USD || goalNumber > MAX_GOAL_USD) &&
      `The goal must be a whole number of dollars from $${MIN_GOAL_USD} to $${MAX_GOAL_USD} while the contracts are unaudited.`,
  ].filter((p): p is string => typeof p === 'string');
  const deployment = practice ? null : chainDeployment();
  const unavailable = !practice && (backend.unavailableReason ?? (deployment ? null : 'Not deployed yet.'));

  function params(): PotParams {
    return {
      payee: payee!,
      goal: BigInt(goalNumber) * 10n ** BigInt(USDT_DECIMALS),
      deadline: BigInt(backend.now() + duration),
      salt: randomSalt(),
      title: title.trim(),
      details: details.trim(),
    };
  }

  async function create() {
    setError(null);
    try {
      const p = params();
      const { pot } = backend.createPotRequest(p);
      if (practice) {
        setBusy('The practice payee is signing…');
        const { practice: controls } = practiceMode();
        const signature = await controls.payee.signTypedData(backend.createPotRequest(p).typedData);
        await controls.createPot(p, signature);
        setCreated({ pot, hash: null });
      } else {
        setBusy('Sign the fund’s terms in your wallet…');
        const hash = await signAndCreatePot({
          chain: CHAIN,
          rpcUrl: RPC_URLS[0]!,
          factory: deployment!.factory,
          payee: payee!,
          params: p,
          pot,
          onSigned: () => setBusy('Confirm the transaction that opens the fund…'),
        });
        setCreated({ pot, hash });
      }
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  if (created) {
    return (
      <article className="opened">
        <Seal address={created.pot} size={168} draw />
        <h1>The fund is open</h1>
        <p className="lede">
          Nobody can change its payee, goal or deadline now. Share its link; contributors need nothing but ZEC.
        </p>
        <div className="actions">
          <button className="button button-primary" onClick={() => navigate({ page: 'pot', pot: created.pot }, practice)}>
            Go to the fund
          </button>
          <TxLink backend={backend} hash={created.hash} />
        </div>
      </article>
    );
  }

  // The real engraving comes from the fund's address, which comes from every term. Until then, draw one from the form.
  const draft = keccak256(stringToHex(JSON.stringify([title.trim(), details.trim(), goal, duration, payee]))).slice(0, 42) as Address;
  const notGiven = <span className="not-given">Not given yet</span>;
  return (
    <article>
      <h1>Open a fund</h1>
      <p className="lede">
        Set a goal and a deadline for one cause. The payee, the only address the money can ever go to, signs the terms.
        That proves they agreed, and it fixes every term for good.
      </p>
      {unavailable && (
        <Notice>
          {unavailable} You can <a href="#/practice/create">open a practice fund</a> now.
        </Notice>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <div className="with-panel">
          <div className="main-column">
            <div className="step-body">
              <div className="field">
                <label htmlFor="title">Title</label>
                <p className="hint" id="title-hint">
                  Name the case, for example “Tenants’ repair case: legal fund”
                </p>
                <input id="title" aria-describedby="title-hint" value={title} maxLength={MAX_TITLE_BYTES} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="details">What it pays for, and to whom</label>
                <p className="hint" id="details-hint">
                  Stored on-chain with the payee’s signature, so anyone can check it
                </p>
                <textarea id="details" aria-describedby="details-hint details-count" rows={5} value={details} onChange={(e) => setDetails(e.target.value)} />
                <p className="hint" id="details-count">
                  {bytes(details)} of {MAX_DETAILS_BYTES} bytes used
                </p>
              </div>
              <div className="field-row">
                <div className="field">
                  <label htmlFor="goal">Goal, in US dollars</label>
                  <input id="goal" inputMode="numeric" value={goal} onChange={(e) => setGoal(e.target.value.replace(/[^\d]/g, ''))} />
                </div>
                <div className="field">
                  <label htmlFor="duration">Open for</label>
                  <select id="duration" value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                    {FUND_DURATIONS.map((d) => (
                      <option key={d.seconds} value={d.seconds}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="field">
                <span className="field-label">Payee</span>
                {practice ? (
                  <p className="hint">
                    The practice payee, <code>{shortHex(payee!)}</code>. It signs in your browser.
                  </p>
                ) : payee ? (
                  <p className="hint">
                    Signing as <code>{payee}</code>. This wallet will be the only one that can ever be paid.
                  </p>
                ) : hasBrowserWallet() ? (
                  <>
                    <p className="hint">The payee signs from their own wallet. It costs them a few cents of BNB in gas.</p>
                    <div className="actions actions-tight">
                      <button
                        type="button"
                        className="button"
                        onClick={async () => {
                          setError(null);
                          try {
                            setPayee(await connectPayee(CHAIN));
                          } catch (e) {
                            setError(friendlyError(e));
                          }
                        }}
                      >
                        Connect the payee’s wallet
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="hint">
                    The payee needs a browser wallet on BNB Chain (for example{' '}
                    <ExternalLink href="https://metamask.io/download/">MetaMask</ExternalLink>) to sign. Opening a fund costs a few
                    cents of BNB in gas.
                  </p>
                )}
              </div>

              {problems.length > 0 && (title || details) && (
                <ul className="problems">
                  {problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}
              <div className="actions">
                <button
                  type="submit"
                  className="button button-primary"
                  disabled={!payee || problems.length > 0 || busy !== null || Boolean(unavailable)}
                >
                  {busy ? <Spinner label={busy} /> : practice ? 'Sign and open the practice fund' : 'Sign and open the fund'}
                </button>
              </div>
              {error && <Notice tone="error">{error}</Notice>}
            </div>
          </div>

          <aside className="deed deed-draft" aria-labelledby="terms">
            <Strip address={draft} height={14} />
            <div className="deed-body">
              <Seal address={draft} size={104} />
              <h2 id="terms">{title.trim() || 'Your fund'}</h2>
              <p>
                If {goalNumber > 0 ? `$${goalNumber}.00` : 'the goal'} is raised by {formatDateTime(backend.now() + duration)}, the
                fund pays all of it to the payee. If not, every contributor can take their money back.
              </p>
              <dl className="terms">
                <div>
                  <dt>Goal</dt>
                  <dd>{goalNumber > 0 ? `$${goalNumber}.00 in USDT` : notGiven}</dd>
                </div>
                <div>
                  <dt>Deadline</dt>
                  <dd>{formatDateTime(backend.now() + duration)}</dd>
                </div>
              </dl>
              <div className="signature">
                <p className="signature-line">{payee ? <code>{shortHex(payee, 8)}</code> : <span className="visually-hidden">Not signed yet</span>}</p>
                <p>The payee signs here. After that, nobody can change a word, including us.</p>
              </div>
              <p className="deed-note">The engraving is drawn from the terms. Change one letter and it changes.</p>
            </div>
          </aside>
        </div>
      </form>
    </article>
  );
}
