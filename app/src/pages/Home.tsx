import type { Address } from 'viem';
import type { Backend, FeaturedPot } from '../backend/types';
import { ExternalLink, Ledger, Link, Loading, Notice, ScrollButton, Spinner, StatusLabel, Tally, TxLink } from '../components';
import { chainDeployment, practiceMode } from '../config';
import { Seal, Strip } from '../engraving';
import { DonorListComparison, MoneyRoute, RedactedRecord } from '../figures';
import { useApp, useAsync, useBackendVersion, useNow, useRelease } from '../hooks';
import { MEASURED_COSTS } from '../lib/constants';
import { formatTimeLeft, formatUsd, formatUsdShort, shortHex } from '../lib/format';
import { allRefunded } from '../lib/pot';
import { href } from '../router';

function useFund(backend: Backend, address: Address) {
  const version = useBackendVersion(backend);
  const pot = useAsync(() => backend.pot(address), [backend, address, version]);
  const ledger = useAsync(
    () => (pot.data ? backend.ledger(address, pot.data.ledgerLength) : Promise.resolve(undefined)),
    [backend, address, version, pot.data?.ledgerLength],
  );
  return { pot, lines: ledger.data };
}

/** The whole idea in one picture: a real fund's statement, with nothing in the Name column. */
function HeroStatement({ backend, address }: { backend: Backend; address: Address }) {
  const now = useNow(backend, 30_000);
  const { pot, lines } = useFund(backend, address);
  const p = pot.data;
  return (
    <div className="sheet">
      <Strip address={address} height={16} />
      {p && (
        <div className="sheet-body">
          <header className="sheet-head">
            <Seal address={address} size={84} draw />
            <div>
              <p>
                <span>Statement of account</span>
                <span>{backend.mode === 'live' ? 'BNB Chain' : backend.mode === 'practice' ? 'Practice fund' : 'Local test fund'}</span>
              </p>
              <h2>
                <a href={href({ page: 'pot', pot: address }, backend.mode === 'practice')}>{p.title}</a>
              </h2>
              <p>
                <code>{shortHex(address)}</code>
                <span>{p.status === 'open' ? formatTimeLeft(p.deadline, now) : <StatusLabel status={p.status} refunded={allRefunded(p)} />}</span>
              </p>
            </div>
          </header>
          {lines && <Ledger lines={lines} latest={4} payee={p.payee} />}
          <div className="sheet-total">
            <p>
              Raised <strong>{formatUsd(p.raised)}</strong>
            </p>
            <Tally raised={p.raised} goal={p.goal} lines={lines} />
            <p>Goal {formatUsd(p.goal)}</p>
          </div>
          <p className="sheet-foot">This is all the fund knows. It never learns a name.</p>
        </div>
      )}
    </div>
  );
}

function RegisterEntry({ backend, fund }: { backend: Backend; fund: FeaturedPot }) {
  const now = useNow(backend, 30_000);
  const { pot, lines } = useFund(backend, fund.address);
  const { release, releasing, result } = useRelease(backend, fund.address, pot.reload);
  const p = pot.data;
  return (
    <li>
      <Seal address={fund.address} size={88} />
      <div className="register-title">
        <h3>
          <a href={href({ page: 'pot', pot: fund.address }, backend.mode === 'practice')}>{p?.title ?? fund.label}</a>
        </h3>
        <p>{p ? p.details || fund.story : pot.error ? 'Couldn’t load this fund right now.' : 'Loading…'}</p>
      </div>
      {p && (
        <div className="register-figures">
          <p>
            <strong>{formatUsdShort(p.raised)}</strong> of {formatUsdShort(p.goal)}
          </p>
          <Tally raised={p.raised} goal={p.goal} lines={lines} />
          <p>
            <StatusLabel status={p.status} refunded={allRefunded(p)} />
            {p.status === 'open' && <span className="muted">{formatTimeLeft(p.deadline, now)}</span>}
            {result && 'hash' in result && result.hash && <TxLink backend={backend} hash={result.hash} label="Transaction" />}
          </p>
          {p.status === 'goalMet' && (
            <button className="button button-small" onClick={() => void release()} disabled={releasing}>
              {releasing ? <Spinner label="Sending to the payee…" /> : 'Release it to the payee'}
              <span className="visually-hidden">: {p.title}</span>
            </button>
          )}
          {result && 'error' in result && <p role="alert">{result.error}</p>}
        </div>
      )}
    </li>
  );
}

function Register({ backend, funds }: { backend: Backend; funds: FeaturedPot[] }) {
  return (
    <ul className="register">
      {funds.map((f) => (
        <RegisterEntry key={f.address} backend={backend} fund={f} />
      ))}
    </ul>
  );
}

const cents = (dollars: string) => Math.round(Number(dollars) * 100);

export function Home() {
  const { backend, practice } = useApp();
  const version = useBackendVersion(backend);
  const pots = useAsync(() => backend.featuredPots(), [backend, version]);
  const deployment = practice ? null : chainDeployment();
  // The first click goes straight to a fund: a practice one when there is no live one to show.
  const practicePots = useAsync(() => practiceMode().featuredPots(), [version]);
  const firstPractice = practicePots.data?.[0]?.address;
  const firstLive = practice ? undefined : pots.data?.[0]?.address;

  const shown = firstLive ? { backend, address: firstLive } : firstPractice ? { backend: practiceMode(), address: firstPractice } : null;

  return (
    <>
      <section className="hero">
        {shown && <Seal address={shown.address} size={1080} line={0.7} className="hero-engraving" />}
        <div className="container">
          <div className="hero-text">
            <h1>A fund that can refund you without knowing who you are.</h1>
            <p className="lede">
              Back a legal defence from shielded ZEC and stay off the donor list. BNB Chain holds the money for one signed
              payee. If the goal is missed, your share comes back to a fresh shielded address.
            </p>
            <div className="actions">
              {practice ? (
                firstPractice && (
                  <Link to={{ page: 'pot', pot: firstPractice }} className="button button-primary">
                    Open the first practice fund
                  </Link>
                )
              ) : (
                <a href={firstPractice ? href({ page: 'pot', pot: firstPractice }, true) : '#/practice'} className="button button-primary">
                  Try it with practice money
                </a>
              )}
              <ScrollButton target="route">See how it works</ScrollButton>
            </div>
            <p className="hero-note">No account, and no wallet needed to try it. It takes about a minute.</p>
          </div>
          {shown ? <HeroStatement backend={shown.backend} address={shown.address} /> : <div className="sheet" />}
        </div>
      </section>

      <section className="section" aria-labelledby="problem">
        <div className="container problem">
          <div>
            <h2 id="problem">People want to give without being listed</h2>
            <p>
              In 2026 the Tor Project ran a crowdfunding round with 580 donors. To show its totals in public it had to take
              unshielded ZEC, though ZEC holders had asked to give shielded. Doing both was possible, but needed more
              engineering than the team had capacity for.
            </p>
            <blockquote>
              <p>“It’s clear people want this kind of privacy for donation campaigns.”</p>
              <footer>
                The campaign’s organiser on the{' '}
                <ExternalLink href="https://forum.zcashcommunity.com/t/grant-proposal-using-zcash-in-an-internet-freedom-crowdfunding-campaign/55538/10">
                  Zcash forum, August 2026
                </ExternalLink>
                . We have no connection to the Tor Project.
              </footer>
            </blockquote>
            <p>
              A legal fund needs it most. Twenty tenants want a lawyer, but the first name on a donor list is the first one
              the landlord reads. A quarter of private renters in England said they hadn’t even asked for repairs, in case they
              were evicted (<ExternalLink href="https://uk.news.yahoo.com/quarter-renters-not-ask-repairs-230100702.html">YouGov for Shelter, 2023</ExternalLink>).
            </p>
            <p>A fund here shows its total to everyone and has no donor list to show.</p>
          </div>
          <DonorListComparison />
        </div>
      </section>

      <section className="section section-wash" id="route" aria-labelledby="route-title" tabIndex={-1}>
        <div className="container">
          <header className="section-head">
            <h2 id="route-title">How to refund someone you can’t name</h2>
            <p>
              An anonymous payment normally can’t be returned, because nobody knows who to send it to. Here a one-time key is
              the claim, so the fund never needs a name.
            </p>
          </header>
          <MoneyRoute />
          <dl className="why-both">
            <div>
              <dt>Why ZEC</dt>
              <dd>
                Shielded ZEC pays in without showing a wallet, and a refund lands at a fresh address that leads to nothing
                else. On BNB Chain, every payment shows the wallet it came from.
              </dd>
            </div>
            <div>
              <dt>Why BNB Chain</dt>
              <dd>
                A contract holds the dollars to a payee, a goal and a deadline that nobody can change. Zcash has no contracts
                that could hold money to a promise.
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="section" aria-labelledby="who-sees">
        <div className="container">
          <header className="section-head">
            <h2 id="who-sees">Who can see what</h2>
            <p>
              Privacy claims should be specific. Pick an onlooker to see the record as they would. Anyone can look in all three
              public places, and nobody can hide timing: paying minutes after buying ZEC on an exchange can link you.
            </p>
          </header>
          <RedactedRecord />
        </div>
      </section>

      <section className="section section-wash" id="funds" aria-labelledby="funds-title" tabIndex={-1}>
        <div className="container">
          <header className="section-head">
            <h2 id="funds-title">{practice || pots.data?.length === 0 ? 'Practice funds' : 'Funds'}</h2>
            <p>
              {pots.data?.length === 0 && !practice
                ? `${backend.unavailableReason ?? 'No live fund is open yet.'} Until then, these use practice money and work the same way.`
                : practice
                  ? 'For tenants, workers and communities who need a lawyer, where nobody wants to go first.'
                  : 'Demos we set up ourselves, with real money on BNB Chain. None is a real legal case.'}
            </p>
          </header>
          {pots.loading && !pots.data && <Loading />}
          {pots.error && <Notice tone="error">Couldn’t load the funds. {pots.error.message}</Notice>}
          {pots.data && pots.data.length > 0 && <Register backend={backend} funds={pots.data} />}
          {pots.data?.length === 0 && practicePots.data && <Register backend={practiceMode()} funds={practicePots.data} />}
        </div>
      </section>

      <section className="section">
        <div className="container two-up">
          <div>
            <h2 id="costs">What it costs</h2>
            <table aria-labelledby="costs" className="costs">
              <thead>
                <tr>
                  <th scope="col">The fund receives</th>
                  <th scope="col" className="num">
                    You pay
                  </th>
                  <th scope="col" className="num">
                    A refund returns
                  </th>
                  <th scope="col" className="num">
                    There and back
                  </th>
                </tr>
              </thead>
              <tbody>
                {MEASURED_COSTS.map((c) => (
                  <tr key={c.tier}>
                    <th scope="row" className="num-start">
                      ${c.tier}.00
                    </th>
                    <td className="num">${c.pays}</td>
                    <td className="num">${c.returned}</td>
                    <td className="num">${((cents(c.pays) - cents(c.returned)) / 100).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="footnote">
              All of it is the cost of swapping between ZEC and dollars, from live NEAR Intents quotes on 22 December 2026. Our
              own first $5 cost $5.08 and returned $4.69. We add no fee. You see today’s price before you pay.
            </p>
          </div>
          <div>
            <h2 id="limits">What it doesn’t do</h2>
            <dl className="limits">
              <div>
                <dt>Count people</dt>
                <dd>It counts money. One person can pay twice.</dd>
              </div>
              <div>
                <dt>Replace a lost slip</dt>
                <dd>Lose the slip and you lose the refund. Nobody can issue another.</dd>
              </div>
              <div>
                <dt>Judge a cause</dt>
                <dd>The payee’s signature proves who gets the money, not that the story is true. A payee can also add their own money to
                  reach the goal.</dd>
              </div>
              <div>
                <dt>Come with an audit</dt>
                <dd>
                  So no goal can be over $100.{' '}
                  <a href="#/proof">{deployment ? 'See every contract and transaction' : 'See how the contracts are checked'}</a>
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </section>
    </>
  );
}
