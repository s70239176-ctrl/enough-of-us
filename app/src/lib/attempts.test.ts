import { describe, expect, it } from 'vitest';
import { createPracticeBackend } from '../backend/practice';
import type { Backend } from '../backend/types';
import { potAbi, potFactoryAbi } from './abi.generated';
import { attemptsFor, runAttempt } from './attempts';
import { MemoryStorage } from './slip';

const contractErrors = new Set<string>([...potAbi, ...potFactoryAbi].flatMap((e) => (e.type === 'error' ? [e.name] : [])));

async function world(ending: 'open' | 'failed' | 'goalMet' | 'released') {
  const storage = new MemoryStorage() as unknown as Storage;
  const backend = createPracticeBackend(storage);
  const address = (await backend.featuredPots())[0]!.address;
  if (ending === 'failed') backend.practice.fastForwardTo(address);
  if (ending === 'goalMet' || ending === 'released') await backend.practice.fillGoal(address);
  if (ending === 'released') await backend.release(address);
  const pot = await backend.pot(address);
  expect(pot.status).toBe(ending);
  return { backend, pot };
}

describe('try to cheat this fund', () => {
  it.each(['open', 'failed', 'goalMet', 'released'] as const)('%s: every cheat is refused for the reason given, and nothing changes', async (ending) => {
    const { backend, pot } = await world(ending);
    const attempts = attemptsFor(pot);
    const cheats = attempts.filter((a) => a.expected !== null);
    // Once the goal is met, paying the payee isn't cheating: anyone may do it.
    expect(cheats).toHaveLength(ending === 'goalMet' ? 5 : 6);
    for (const cheat of cheats) {
      expect(contractErrors, cheat.id).toContain(cheat.expected);
      expect(await runAttempt(backend, cheat), cheat.id).toEqual({ kind: 'refused', error: cheat.expected, asExpected: true });
    }
    expect(await backend.pot(pot.address)).toEqual(pot);
  });

  it('accepts the honest request without opening anything, so the check can say yes', async () => {
    const { backend, pot } = await world('open');
    const honest = attemptsFor(pot).filter((a) => a.expected === null);
    expect(honest).toHaveLength(1);
    const before = await backend.featuredPots();
    expect(await runAttempt(backend, honest[0]!)).toEqual({ kind: 'accepted', asExpected: true });
    expect(await backend.featuredPots()).toEqual(before);
  });

  it('never reports a network failure as a refusal, or a wrong answer as the right one', async () => {
    const { backend, pot } = await world('open');
    const [cheat] = attemptsFor(pot);
    const answering = (tryCall: Backend['tryCall']) => runAttempt({ ...backend, tryCall }, cheat!);
    const failure = new Error('Failed to fetch');
    expect(await answering(() => Promise.reject(failure))).toEqual({ kind: 'unanswered', reason: failure });
    expect(await answering(async () => ({ accepted: true }))).toEqual({ kind: 'accepted', asExpected: false });
    expect(await answering(async () => ({ accepted: false, error: 'Paused' }))).toEqual({ kind: 'refused', error: 'Paused', asExpected: false });
  });
});
