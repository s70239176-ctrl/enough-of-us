import { type Ref, useState } from 'react';
import { ExternalLink, Spinner } from './components';
import { friendlyError, useApp } from './hooks';
import { type Attempt, type Outcome, attemptsFor, runAttempt } from './lib/attempts';
import type { PotSummary } from './lib/pot';

/**
 * Lets anyone ask the contracts to break their own rules, and shows what they answer. Each question is an eth_call:
 * nothing is sent, so it needs no wallet and can't move money.
 */
export function CheatCheck({ pot, sectionRef }: { pot: PotSummary; sectionRef?: Ref<HTMLElement> }) {
  const { backend } = useApp();
  const [outcomes, setOutcomes] = useState<Record<string, Outcome | 'asking'>>({});
  const attempts = attemptsFor(pot);
  const cheats = attempts.filter((a) => a.expected !== null);

  async function ask(attempt: Attempt) {
    setOutcomes((o) => ({ ...o, [attempt.id]: 'asking' }));
    const outcome = await runAttempt(backend, attempt);
    setOutcomes((o) => ({ ...o, [attempt.id]: outcome }));
  }

  const answers = attempts.flatMap((a) => {
    const outcome = outcomes[a.id];
    return outcome && outcome !== 'asking' ? [{ attempt: a, outcome }] : [];
  });
  const asking = Object.values(outcomes).includes('asking');
  const refused = answers.filter(({ attempt, outcome }) => attempt.expected !== null && outcome.kind === 'refused').length;
  const honest = answers.some(({ attempt, outcome }) => attempt.expected === null && outcome.kind === 'accepted');
  const potUrl = backend.addressUrl(pot.address);

  return (
    <section aria-labelledby="cheat-title" ref={sectionRef} tabIndex={-1}>
      <h2 id="cheat-title">Try to cheat this fund</h2>
      {backend.mode === 'practice' ? (
        <p>
          Ask the fund to do things it should refuse. These answers come from practice mode’s copy of the contract’s rules, in
          your browser. On a live fund, the same buttons ask the contract on BNB Chain.
        </p>
      ) : (
        <p>
          Ask the fund to do things it should refuse. The answers come from{' '}
          {potUrl ? <ExternalLink href={potUrl}>the contract itself</ExternalLink> : 'the contract itself'}, on{' '}
          {backend.mode === 'live' ? 'BNB Chain' : 'the local test chain'}. These are questions, not transactions: nothing is
          sent, no money moves and it costs nothing.
        </p>
      )}
      <div className="actions actions-tight">
        <button className="button" onClick={() => void Promise.all(attempts.map(ask))} disabled={asking}>
          Try all {attempts.length}
        </button>
        <p className="attempts-summary" role="status">
          {answers.length === attempts.length &&
            `${refused} of ${cheats.length} cheats refused${honest ? ', and the honest request accepted' : ''}.`}
        </p>
      </div>
      <ol className="attempts">
        {attempts.map((attempt) => (
          <AttemptRow key={attempt.id} attempt={attempt} outcome={outcomes[attempt.id]} onAsk={() => void ask(attempt)} />
        ))}
      </ol>
    </section>
  );
}

function AttemptRow({ attempt, outcome, onAsk }: { attempt: Attempt; outcome: Outcome | 'asking' | undefined; onAsk: () => void }) {
  const answered = outcome && outcome !== 'asking' ? outcome : undefined;
  return (
    <li>
      <div>
        <h3>{attempt.title}</h3>
        <p>{attempt.asks}</p>
      </div>
      <div className="attempt-answer" role="status">
        {!answered && (
          <button className="button button-small" onClick={onAsk} disabled={outcome === 'asking'}>
            {outcome === 'asking' ? <Spinner label="Asking…" /> : 'Try it'}
            <span className="visually-hidden">: {attempt.title}</span>
          </button>
        )}
        {answered?.kind === 'refused' && (
          <>
            <span className={`status ${attempt.expected === null ? 'status-breach' : 'status-held'}`}>Refused</span>
            <code>{answered.error}</code>
          </>
        )}
        {answered?.kind === 'accepted' && (
          <span className={`status ${answered.asExpected ? 'status-held' : 'status-breach'}`}>Accepted</span>
        )}
        {answered?.kind === 'unanswered' && (
          <button className="button button-small" onClick={onAsk}>
            Ask again
            <span className="visually-hidden">: {attempt.title}</span>
          </button>
        )}
      </div>
      {answered && <p className="attempt-because">{explain(attempt, answered)}</p>}
    </li>
  );
}

function explain(attempt: Attempt, outcome: Outcome): string {
  if (outcome.kind === 'unanswered') return `No answer from the contract, so this proves nothing yet. ${friendlyError(outcome.reason)}`;
  if (outcome.asExpected) return attempt.because;
  if (outcome.kind === 'accepted') return 'This should have been refused. Please don’t use this fund, and tell us what you saw.';
  if (attempt.expected === null) return 'This should have been accepted, so don’t rely on the refusals above either.';
  return `Refused, though for a different reason than we expected (${attempt.expected}).`;
}
