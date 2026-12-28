/**
 * Practice mode's "Make something go wrong". Each button breaks a real step of the flow, and the recovery that follows
 * runs on the same screens and rules a live failure would use.
 */
export interface Breakage {
  label: string;
  /** What will happen to the money. */
  outcome: string;
  run: () => void;
}

export function BreakIt({ heading: Heading, intro, ways, disabled }: { heading: 'h2' | 'h3'; intro: string; ways: Breakage[]; disabled: boolean }) {
  return (
    <section className="practice-controls break-it" aria-label="Make something go wrong">
      <Heading>Make something go wrong</Heading>
      <p>{intro}</p>
      <ul>
        {ways.map((way) => (
          <li key={way.label}>
            <button type="button" className="button button-small" onClick={way.run} disabled={disabled}>
              {way.label}
            </button>
            <p>{way.outcome}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
